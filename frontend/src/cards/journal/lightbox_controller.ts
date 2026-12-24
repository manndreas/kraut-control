/**
 * Lit `ReactiveController` managing the unified Grow Journal Lightbox dialog:
 * photo/timelapse opening, keyboard navigation (Escape, Tab focus trap,
 * ArrowLeft/ArrowRight), delete-confirmation sub-state, trigger focus
 * restoration, and live push reconciliation when entries/media change.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { trapDialogFocus } from "../../components/media_lightbox.ts";
import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import type {
  JournalCameraMeta,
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

export type JournalLightboxHost = ReactiveControllerHost & {
  isConnected: boolean;
  shadowRoot: ShadowRoot | null;
};

export interface JournalLightboxOptions {
  getPayload: () => JournalPayload | null;
  getLang: () => string;
  getLabels: () => Readonly<Record<JournalCardI18nKey, string>>;
  enqueueMediaFetch: (path: string, opts?: { priority?: boolean; forceRefresh?: boolean }) => void;
}

export class JournalLightboxController implements ReactiveController {
  private readonly _host: JournalLightboxHost;
  private readonly _options: JournalLightboxOptions;
  private _media: LightboxMedia | null = null;
  private _snapshotList: JournalSnapshotItem[] | null = null;
  private _confirmDelete = false;
  private _actionError = "";
  private _noteDraft = "";
  private _noteDirty = false;
  private _trigger: HTMLElement | null = null;
  private _focusSeq = 0;

  private readonly _onKeyDown = (ev: KeyboardEvent): void => {
    if (!this._media) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      if (this._confirmDelete) {
        this.cancelConfirmDelete(true);
        return;
      }
      this.close();
      return;
    }
    if (ev.key === "Tab") {
      this._trapFocus(ev);
      return;
    }
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const active = this._safeShadowActiveElement();
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      return;
    }
    if (ev.key === "ArrowLeft" && this._media.snapshotIndex != null) {
      ev.preventDefault();
      this.step(-1);
    } else if (ev.key === "ArrowRight" && this._media.snapshotIndex != null) {
      ev.preventDefault();
      this.step(1);
    }
  };

  constructor(host: JournalLightboxHost, options: JournalLightboxOptions) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  get media(): LightboxMedia | null {
    return this._media;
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
    this._actionError = message;
    this._host.requestUpdate();
  }

  dismissActionError(): void {
    if (!this._actionError) return;
    this._actionError = "";
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || focusSeq !== this._focusSeq || this._media === null) {
        return;
      }
      const closeBtn = this._host.shadowRoot?.querySelector<HTMLElement>(
        '[data-close-lightbox="true"]',
      );
      closeBtn?.focus?.();
    });
  }

  setNoteDraft(value: string): void {
    this._noteDraft = value;
    this._noteDirty = true;
    this._host.requestUpdate();
  }

  markNoteSaved(entryId: string, value: string): void {
    if (this._media?.entryId !== entryId) return;
    this._noteDraft = value;
    this._noteDirty = false;
    this._host.requestUpdate();
  }

  hostConnected(): void {
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", this._onKeyDown, true);
    }
  }

  hostDisconnected(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", this._onKeyDown, true);
    }
  }

  toggleConfirmDelete(): void {
    this._confirmDelete = !this._confirmDelete;
    const focusSeq = ++this._focusSeq;
    const targetSelector = this._confirmDelete
      ? '[data-confirm-lightbox-cancel="true"]'
      : '[data-lightbox-delete="true"]';
    this._host.requestUpdate();
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || focusSeq !== this._focusSeq || this._media === null) {
        return;
      }
      this._host.shadowRoot?.querySelector<HTMLElement>(targetSelector)?.focus?.();
    });
  }

  cancelConfirmDelete(restoreFocus = true): void {
    if (!this._confirmDelete) return;
    this._confirmDelete = false;
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    if (!restoreFocus) return;
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || focusSeq !== this._focusSeq || this._media === null) {
        return;
      }
      this._host.shadowRoot?.querySelector<HTMLElement>('[data-lightbox-delete="true"]')?.focus?.();
    });
  }

  /** Reset state silently without focus restoration (e.g. on run switch). */
  reset(): void {
    this._media = null;
    this._snapshotList = null;
    this._confirmDelete = false;
    this._actionError = "";
    this._noteDraft = "";
    this._noteDirty = false;
    this._trigger = null;
    this._host.requestUpdate();
  }

  openSnapshot(index: number): void {
    this._snapshotList = null;
    const snaps = this._options.getPayload()?.snapshots || [];
    this._openSnapshotAt(snaps, index);
  }

  openSnapshotFromList(snapshots: readonly JournalSnapshotItem[], index: number): void {
    this._snapshotList = [...snapshots];
    this._openSnapshotAt(this._snapshotList, index);
  }

  private _openSnapshotAt(snaps: readonly JournalSnapshotItem[], index: number): void {
    const snap = snaps[index];
    if (!snap?.image_url) return;
    this._options.enqueueMediaFetch(snap.image_url, { priority: true });
    const L = this._options.getLabels();
    const lang = this._options.getLang();
    const climate = formatClimateContext(snap, lang, L.rh_unit);
    const ts = formatJournalTimestamp(snap.captured_at, lang);
    const owningEntry = (this._options.getPayload()?.timeline || []).find(
      (e) => e.entry_id === snap.entry_id,
    );
    this._noteDraft = owningEntry?.text ?? snap.note ?? "";
    this._noteDirty = false;
    this._setMedia({
      path: snap.image_url,
      entryId: snap.entry_id || null,
      filePath: snap.file_path || null,
      source: snap.source,
      title: `${L.day_prefix} ${snap.run_day} · ${snap.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: index,
      cameraLabel: snap.camera_label || null,
      capturedAt: snap.captured_at || null,
    });
  }

  openPhotoUrl(item: JournalTimelineItem, specificUrl?: string | null): void {
    const mediaList = item.media || [];
    const matchedMedia = specificUrl
      ? mediaList.find((m) => m.image_url === specificUrl)
      : mediaList[0];
    const targetUrl = specificUrl || matchedMedia?.image_url;
    if (!targetUrl) return;
    const snaps = this._options.getPayload()?.snapshots || [];
    const matchIdx = snaps.findIndex((s) => s.image_url === targetUrl);
    if (matchIdx >= 0 && snaps[matchIdx].entry_id === item.entry_id) {
      this.openSnapshot(matchIdx);
      return;
    }
    this._options.enqueueMediaFetch(targetUrl, { priority: true });
    const L = this._options.getLabels();
    const lang = this._options.getLang();
    const climate = formatClimateContext(item, lang, L.rh_unit);
    const ts = formatJournalTimestamp(matchedMedia?.captured_at || item.timestamp_utc, lang);
    this._noteDraft = item.text || "";
    this._noteDirty = false;
    this._setMedia({
      path: targetUrl,
      entryId: item.entry_id || null,
      filePath: matchedMedia?.file_path || null,
      source: matchedMedia?.source,
      title: `${L.day_prefix} ${item.run_day} · ${item.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: matchIdx >= 0 ? matchIdx : null,
      cameraLabel: matchedMedia?.camera_label || null,
      capturedAt: matchedMedia?.captured_at || item.timestamp_utc || null,
    });
  }

  openTimelapse(run: JournalRunSummary): void {
    const tlUrl = run.timelapse_url || run.timelapse_generate_url;
    if (!tlUrl) return;
    this._options.enqueueMediaFetch(tlUrl, { priority: true, forceRefresh: true });
    const L = this._options.getLabels();
    this._noteDraft = "";
    this._noteDirty = false;
    this._setMedia({
      path: tlUrl,
      entryId: null,
      filePath: null,
      title: `${L.timelapse_title} · ${runDisplayLabel(run)}`,
      subtitle: `${run.snapshot_count} ${L.photos_unit}`,
      snapshotIndex: null,
    });
  }

  openCameraTimelapse(run: JournalRunSummary, camera: JournalCameraMeta): void {
    const tlUrl = camera.timelapse_url || camera.timelapse_generate_url;
    if (!tlUrl) return;
    this._options.enqueueMediaFetch(tlUrl, { priority: true, forceRefresh: true });
    const L = this._options.getLabels();
    this._noteDraft = "";
    this._noteDirty = false;
    this._setMedia({
      path: tlUrl,
      entryId: null,
      filePath: null,
      title: `${L.timelapse_title} · ${camera.label}`,
      subtitle: `${runDisplayLabel(run)} · ${camera.snapshot_count} ${L.photos_unit}`,
      snapshotIndex: null,
    });
  }

  step(delta: number): void {
    const cur = this._media;
    const snaps = this.activeSnapshots;
    if (!cur || cur.snapshotIndex == null || snaps.length < 2) return;
    const nextIdx = (cur.snapshotIndex + delta + snaps.length) % snaps.length;
    this._openSnapshotAt(snaps, nextIdx);
  }

  close(restoreFocus = true): void {
    this._media = null;
    this._snapshotList = null;
    this._confirmDelete = false;
    this._actionError = "";
    const prev = this._trigger;
    this._trigger = null;
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    if (!restoreFocus) return;
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || focusSeq !== this._focusSeq || this._media !== null) {
        return;
      }
      if (prev?.isConnected && typeof prev.focus === "function") {
        prev.focus();
        return;
      }
      const fallback = this._host.shadowRoot?.querySelector<HTMLElement>(
        '[data-capture-snapshot="true"], #jr-run-select, [data-toggle-composer="true"]',
      );
      fallback?.focus?.();
    });
  }

  /** Re-index or close open Lightbox after a live payload update shifts/removes entries or photos. */
  reconcile(
    snapshots: readonly JournalSnapshotItem[],
    timeline: readonly JournalTimelineItem[],
  ): void {
    if (!this._media) return;
    if (this._snapshotList) {
      const byFilePath = new Map(snapshots.map((s) => [s.file_path, s]));
      const byUrl = new Map(
        snapshots.filter((s) => Boolean(s.image_url)).map((s) => [s.image_url, s]),
      );
      this._snapshotList = this._snapshotList
        .map((item) => byFilePath.get(item.file_path) ?? byUrl.get(item.image_url))
        .filter((item): item is JournalSnapshotItem => Boolean(item));
    }
    const lb = this._media;
    const activeList = this._snapshotList ?? snapshots;

    if (lb.snapshotIndex != null) {
      const nextIdx = activeList.findIndex(
        (snap) =>
          (lb.filePath && snap.file_path === lb.filePath) ||
          (snap.image_url && snap.image_url === lb.path),
      );
      if (nextIdx < 0) {
        this.close();
        return;
      }
      const matchedSnap = activeList[nextIdx];
      const matchedEntry = this._findReconciledEntry(
        timeline,
        lb.entryId,
        matchedSnap.file_path,
        matchedSnap.entry_id,
      );
      this._syncReconciledMedia(lb, nextIdx, matchedSnap, matchedEntry);
    } else if (lb.filePath) {
      const matchedSnap = snapshots.find((snap) => snap.file_path === lb.filePath);
      const matchedEntry = this._findReconciledEntry(
        timeline,
        lb.entryId,
        lb.filePath,
        matchedSnap?.entry_id,
      );
      if (!matchedEntry && !matchedSnap) {
        this.close();
        return;
      }
      this._syncReconciledMedia(lb, null, matchedSnap, matchedEntry);
    }
  }

  private _findReconciledEntry(
    timeline: readonly JournalTimelineItem[],
    currentEntryId: string | null,
    filePath: string | null,
    canonicalEntryId?: string | null,
  ): JournalTimelineItem | undefined {
    const ownsFile = (entry: JournalTimelineItem): boolean =>
      !filePath || Boolean(entry.media?.some((m) => m.file_path === filePath));
    if (currentEntryId) {
      const current = timeline.find((e) => e.entry_id === currentEntryId);
      if (current && ownsFile(current)) return current;
    }
    if (canonicalEntryId) {
      const canonical = timeline.find((e) => e.entry_id === canonicalEntryId);
      if (canonical) return canonical;
    }
    return filePath ? timeline.find((e) => ownsFile(e)) : undefined;
  }

  private _syncReconciledMedia(
    lb: LightboxMedia,
    nextIndex: number | null,
    snap: JournalSnapshotItem | undefined,
    entry: JournalTimelineItem | undefined,
  ): void {
    const fp = snap?.file_path || lb.filePath || null;
    const preferEntry = Boolean(entry && (!snap || entry.entry_id !== snap.entry_id));
    const entryMedia = fp ? entry?.media?.find((m) => m.file_path === fp) : undefined;
    const nextEntryId = entry?.entry_id ?? snap?.entry_id ?? null;
    const metaSource = preferEntry ? entry! : snap!;
    const capturedAt = preferEntry
      ? entryMedia?.captured_at || entry!.timestamp_utc || null
      : snap!.captured_at || null;
    const L = this._options.getLabels();
    const lang = this._options.getLang();
    const climate = formatClimateContext(metaSource, lang, L.rh_unit);
    const ts = formatJournalTimestamp(capturedAt, lang);
    const nextMedia: LightboxMedia = {
      path: (preferEntry ? entryMedia?.image_url : snap?.image_url) || snap?.image_url || lb.path,
      entryId: nextEntryId,
      filePath: fp,
      source: (preferEntry ? entryMedia?.source : snap?.source) ?? lb.source,
      title: `${L.day_prefix} ${metaSource.run_day} · ${metaSource.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: nextIndex,
      cameraLabel:
        (preferEntry ? entryMedia?.camera_label : snap?.camera_label) || snap?.camera_label || null,
      capturedAt,
    };

    const entryChanged = nextEntryId !== lb.entryId;
    let changed =
      nextMedia.snapshotIndex !== lb.snapshotIndex ||
      entryChanged ||
      nextMedia.title !== lb.title ||
      nextMedia.subtitle !== lb.subtitle ||
      nextMedia.cameraLabel !== (lb.cameraLabel ?? null) ||
      nextMedia.capturedAt !== (lb.capturedAt ?? null) ||
      nextMedia.source !== lb.source ||
      nextMedia.path !== lb.path ||
      nextMedia.filePath !== lb.filePath;
    if (changed) {
      this._media = nextMedia;
    }
    if (entryChanged) {
      this._noteDirty = false;
      this._confirmDelete = false;
    }
    const serverText = entry?.text ?? snap?.note ?? "";
    if (!this._noteDirty && serverText !== this._noteDraft) {
      this._noteDraft = serverText;
      changed = true;
    }
    if (changed) this._host.requestUpdate();
  }

  private _safeShadowActiveElement(): HTMLElement | null {
    try {
      return (this._host.shadowRoot?.activeElement as HTMLElement | null) ?? null;
    } catch {
      return null;
    }
  }

  private _setMedia(media: LightboxMedia): void {
    const wasClosed = !this._media;
    if (wasClosed) {
      const active =
        this._safeShadowActiveElement() ||
        (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
      this._trigger = active;
    }
    this._confirmDelete = false;
    this._actionError = "";
    this._media = media;
    this._host.requestUpdate();
    if (!wasClosed) return;
    const focusSeq = ++this._focusSeq;
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || focusSeq !== this._focusSeq || this._media === null) {
        return;
      }
      const closeBtn = this._host.shadowRoot?.querySelector<HTMLElement>(
        '[data-close-lightbox="true"]',
      );
      closeBtn?.focus?.();
    });
  }

  private _trapFocus(ev: KeyboardEvent): void {
    const dialog = this._host.shadowRoot?.querySelector<HTMLElement>(".jr-lightbox-dialog") ?? null;
    trapDialogFocus(this._host.shadowRoot, dialog, ev);
  }
}
