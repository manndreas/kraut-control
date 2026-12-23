/**
 * Lit `ReactiveController` managing the Grow Journal Lightbox dialog:
 * snapshot/photo/timelapse opening, keyboard navigation (Escape, Tab focus
 * trap, ArrowLeft/ArrowRight), delete-confirmation sub-state, trigger focus
 * restoration, and live push reconciliation when snapshots shift or vanish.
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
  private _captionDraft = "";
  private _captionDirty = false;
  private _trigger: HTMLElement | null = null;
  private _focusSeq = 0;

  private readonly _onKeyDown = (ev: KeyboardEvent): void => {
    if (!this._media) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      // Capture-phase window handler stops Escape before document-level confirm bars on sibling cards.
      ev.stopPropagation();
      // First Escape cancels delete confirmation instead of dismissing the entire Lightbox.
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
    // Do not hijack ArrowLeft/ArrowRight while editing the inline photo caption input.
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

  get captionDraft(): string {
    return this._captionDraft;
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

  setCaptionDraft(value: string): void {
    this._captionDraft = value;
    this._captionDirty = true;
    this._host.requestUpdate();
  }

  markCaptionSaved(filePath: string, value: string): void {
    if (this._media?.filePath !== filePath) return;
    this._captionDraft = value;
    this._captionDirty = false;
    this._host.requestUpdate();
  }

  hostConnected(): void {
    if (typeof window !== "undefined") {
      // Capture phase ensures the foreground Lightbox handles Escape ahead of sibling cards' document listeners.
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
    this._captionDraft = "";
    this._captionDirty = false;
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
    this._captionDraft = snap.note || "";
    this._captionDirty = false;
    this._setMedia({
      path: snap.image_url,
      filePath: snap.file_path || null,
      title: `${L.day_prefix} ${snap.run_day} · ${snap.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: index,
      cameraLabel: snap.camera_label || null,
      capturedAt: snap.captured_at || null,
    });
  }

  openPhotoUrl(item: JournalTimelineItem, specificUrl?: string | null): void {
    const targetUrl =
      specificUrl || (item.kind === "snapshot" ? item.image_url : item.image_urls?.[0]);
    if (!targetUrl) return;
    const snaps = this._options.getPayload()?.snapshots || [];
    const matchIdx = snaps.findIndex((s) => s.image_url === targetUrl);
    if (matchIdx >= 0) {
      this.openSnapshot(matchIdx);
      return;
    }
    this._options.enqueueMediaFetch(targetUrl, { priority: true });
    const L = this._options.getLabels();
    const lang = this._options.getLang();
    const climate = formatClimateContext(item, lang, L.rh_unit);
    const ts = formatJournalTimestamp(item.timestamp_utc, lang);
    const urlIdx = item.image_urls ? item.image_urls.indexOf(targetUrl) : -1;
    const matchedFilePath =
      urlIdx >= 0 && item.snapshot_paths?.[urlIdx]
        ? item.snapshot_paths[urlIdx]
        : item.file_path || null;
    this._captionDraft = item.note || "";
    this._captionDirty = false;
    this._setMedia({
      path: targetUrl,
      filePath: matchedFilePath,
      title: `${L.day_prefix} ${item.run_day ?? 1} · ${item.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: null,
      cameraLabel: item.camera_label || null,
      capturedAt: item.timestamp_utc || null,
    });
  }

  openTimelapse(run: JournalRunSummary): void {
    const tlUrl = run.timelapse_url || run.timelapse_generate_url;
    if (!tlUrl) return;
    this._options.enqueueMediaFetch(tlUrl, { priority: true, forceRefresh: true });
    const L = this._options.getLabels();
    this._captionDraft = "";
    this._captionDirty = false;
    this._setMedia({
      path: tlUrl,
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
    this._captionDraft = "";
    this._captionDirty = false;
    this._setMedia({
      path: tlUrl,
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

  close(): void {
    this._media = null;
    this._snapshotList = null;
    this._confirmDelete = false;
    this._actionError = "";
    const prev = this._trigger;
    this._trigger = null;
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    // Restore focus after dialog unmount, falling back if the original trigger was deleted.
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

  /** Re-index or close open Lightbox after a live payload update shifts/removes snapshots. */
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
      } else {
        const matched = activeList[nextIdx];
        let changed = false;
        if (nextIdx !== lb.snapshotIndex) {
          this._media = { ...lb, snapshotIndex: nextIdx };
          changed = true;
        }
        if (!this._captionDirty && (matched.note || "") !== this._captionDraft) {
          this._captionDraft = matched.note || "";
          changed = true;
        }
        if (changed) this._host.requestUpdate();
      }
    } else if (lb.filePath) {
      const stillExists =
        snapshots.some((snap) => snap.file_path === lb.filePath) ||
        timeline.some(
          (item) =>
            item.file_path === lb.filePath || Boolean(item.snapshot_paths?.includes(lb.filePath!)),
        );
      if (!stillExists) {
        this.close();
      }
    }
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
    // Save trigger only on initial open; check shadowRoot first due to Shadow DOM retargeting.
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
    // Only focus Close on initial open so stepping via Next/Prev buttons preserves user focus.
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
