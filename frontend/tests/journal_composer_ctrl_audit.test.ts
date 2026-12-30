/**
 * Dedicated unit, validation, lifecycle, and concurrency tests for `JournalComposerController`.
 */

import type { ReactiveController } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  JournalComposerController,
  type JournalComposerHost,
  type JournalComposerOptions,
} from "../src/cards/journal/composer_controller.ts";
import {
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  PHOTO_PICKER_PAGE_SIZE,
  type PhotoAttachMode,
} from "../src/cards/journal/formatters.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../src/generated/i18n/journal_card.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  HomeAssistant,
  JournalMediaItem,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../src/types.ts";
import {
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalRunSummary,
  makeJournalSnapshotItem,
  makeJournalTimelineItem,
} from "./fixtures/payloads.ts";

class MockComposerHost extends EventTarget implements JournalComposerHost {
  public readonly controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;
  public onRequestUpdate?: () => void;
  private _deferredMode = false;
  private _pendingUpdates: Array<{
    resolve: (value: boolean) => void;
    reject: (reason?: unknown) => void;
  }> = [];

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    const idx = this.controllers.indexOf(controller);
    if (idx >= 0) {
      this.controllers.splice(idx, 1);
    }
  }

  requestUpdate(): void {
    this.updates += 1;
    this.onRequestUpdate?.();
  }

  setDeferred(enabled: boolean): void {
    this._deferredMode = enabled;
  }

  flushUpdates(value = true): void {
    const batch = this._pendingUpdates.splice(0);
    for (const item of batch) {
      item.resolve(value);
    }
  }

  get updateComplete(): Promise<boolean> {
    if (!this._deferredMode) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve, reject) => {
      this._pendingUpdates.push({ resolve, reject });
    });
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSubmitEvent(): Event {
  return new Event("submit", { cancelable: true });
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

function attachFocusTargets(
  host: MockComposerHost,
  selectors: ReadonlyArray<{ attr?: [string, string]; id?: string }>,
): { container: HTMLDivElement; spies: Map<string, ReturnType<typeof vi.fn>> } {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const spies = new Map<string, ReturnType<typeof vi.fn>>();
  for (const spec of selectors) {
    const btn = document.createElement("button");
    let key = "";
    if (spec.id) {
      btn.id = spec.id;
      key = `#${spec.id}`;
    } else if (spec.attr) {
      btn.setAttribute(spec.attr[0], spec.attr[1]);
      key = `[${spec.attr[0]}="${spec.attr[1]}"]`;
    }
    const spy = vi.fn();
    btn.focus = spy;
    spies.set(key, spy);
    shadow.appendChild(btn);
  }
  document.body.appendChild(container);
  host.shadowRoot = shadow;
  return { container, spies };
}

function setupController(overrides?: {
  hass?: HomeAssistant | null;
  payload?: JournalPayload | null;
  fallbackEntity?: string | undefined;
  lang?: string;
  labels?: JournalCardLabels;
  options?: Partial<JournalComposerOptions>;
}) {
  const host = new MockComposerHost();
  const wsCalls: Record<string, unknown>[] = [];
  const feedbackCalls: Array<{ text: string; kind: "" | "is-ok" | "is-warn" | "is-error" }> = [];
  const lightboxErrors: string[] = [];
  const reloadCalls: string[] = [];
  const removedMedia: string[] = [];
  const onPanelOpen = vi.fn();
  let lightboxOpen = false;
  let currentHass: HomeAssistant | null =
    overrides && "hass" in overrides
      ? (overrides.hass ?? null)
      : {
          language: "en",
          callWS: async <T = unknown>(msg: Record<string, unknown>) => {
            wsCalls.push(msg);
            return { response: { entry: { entry_id: "new-1", snapshot_status: "none" } } } as T;
          },
        };
  let currentPayload: JournalPayload | null =
    overrides && "payload" in overrides ? (overrides.payload ?? null) : makeJournalPayload();
  const labels = overrides?.labels ?? JOURNAL_CARD_I18N.en;

  const opts: JournalComposerOptions = {
    getHass: () => currentHass,
    getPayload: () => currentPayload,
    getFallbackEntity: () => overrides?.fallbackEntity,
    getLang: overrides?.lang !== undefined ? () => overrides.lang ?? "" : undefined,
    getLabels: () => labels,
    isActiveMutationTarget: () => true,
    reloadRun: async (runSelector) => {
      reloadCalls.push(runSelector);
    },
    setFeedback: (text, kind) => {
      feedbackCalls.push({ text, kind });
    },
    isLightboxOpen: () => lightboxOpen,
    setLightboxActionError: (msg) => {
      lightboxErrors.push(msg);
    },
    onPanelOpen,
    onMediaRemoved: (fp) => {
      removedMedia.push(fp);
    },
    ...overrides?.options,
  };

  const ctrl = new JournalComposerController(host, opts);
  return {
    host,
    ctrl,
    wsCalls,
    feedbackCalls,
    lightboxErrors,
    reloadCalls,
    removedMedia,
    onPanelOpen,
    setHass: (next: HomeAssistant | null) => {
      currentHass = next;
    },
    setPayload: (next: JournalPayload | null) => {
      currentPayload = next;
    },
    setLightboxOpen: (open: boolean) => {
      lightboxOpen = open;
    },
  };
}

afterEach(() => {
  dismissFallbackToast();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("JournalComposerController lifecycle, panels, focus sequencing, and delete confirm", () => {
  it("registers controller, closes panels safely, and cancels stale focus across reopen/reset/disconnect", async () => {
    const { host, ctrl, onPanelOpen } = setupController();
    const { spies } = attachFocusTargets(host, [
      { id: "jr-content-input" },
      { id: "jr-meta-name" },
      { attr: ["data-toggle-composer", "true"] },
      { attr: ["data-toggle-edit-run", "true"] },
    ]);

    expect(host.controllers).toContain(ctrl);
    expect(ctrl.composerOpen).toBe(false);
    expect(ctrl.editRunOpen).toBe(false);
    expect(ctrl.confirmDeleteEntryId).toBe(null);

    // No-op closes do not schedule updates or focus.
    ctrl.closePanels('[data-toggle-composer="true"]');
    ctrl.cancelEditRun(true);
    ctrl.cancelEditEntry(true);
    expect(host.updates).toBe(0);

    const activeRun = makeJournalRunSummary({ status: "active" });
    host.setDeferred(true);
    ctrl.toggleComposer(activeRun);
    expect(ctrl.composerOpen).toBe(true);
    expect(onPanelOpen).toHaveBeenCalledTimes(1);
    host.flushUpdates();
    await flushMicrotasks();
    expect(spies.get("#jr-content-input")).toHaveBeenCalledTimes(1);

    // Closing with whitespace selector does not schedule focus; valid selector focuses after update.
    ctrl.closePanels("   ");
    host.flushUpdates();
    await flushMicrotasks();
    expect(spies.get('[data-toggle-composer="true"]')).not.toHaveBeenCalled();

    ctrl.toggleComposer(activeRun);
    ctrl.closePanels('[data-toggle-composer="true"]');
    host.flushUpdates();
    await flushMicrotasks();
    expect(spies.get('[data-toggle-composer="true"]')).toHaveBeenCalledTimes(1);

    // Re-opening before updateComplete cancels the queued closePanels focus callback.
    ctrl.toggleComposer(activeRun);
    ctrl.closePanels('[data-toggle-composer="true"]');
    ctrl.toggleComposer(activeRun);
    host.flushUpdates();
    await flushMicrotasks();
    expect(spies.get('[data-toggle-composer="true"]')).toHaveBeenCalledTimes(1);
    expect(spies.get("#jr-content-input")).toHaveBeenCalledTimes(2);

    // hostDisconnected() before updateComplete cancels pending focus even after reconnect.
    ctrl.closePanels('[data-toggle-composer="true"]');
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    host.flushUpdates();
    await flushMicrotasks();
    expect(spies.get('[data-toggle-composer="true"]')).toHaveBeenCalledTimes(1);

    // Closing composer with toggleComposer clears no draft yet closes cleanly.
    ctrl.toggleComposer(activeRun);
    ctrl.toggleComposer(activeRun);
    expect(ctrl.composerOpen).toBe(false);

    // onPanelOpen synchronous throw still calls requestUpdate() in finally for both panels.
    const updatesBefore = host.updates;
    onPanelOpen.mockImplementationOnce(() => {
      throw new Error("panel sync boom");
    });
    expect(() => ctrl.toggleComposer(activeRun)).toThrow("panel sync boom");
    expect(ctrl.composerOpen).toBe(true);
    expect(host.updates).toBe(updatesBefore + 1);

    const updatesBeforeRun = host.updates;
    onPanelOpen.mockImplementationOnce(() => {
      throw new Error("edit-run sync boom");
    });
    expect(() => ctrl.toggleEditRun(activeRun)).toThrow("edit-run sync boom");
    expect(ctrl.editRunOpen).toBe(true);
    expect(ctrl.composerOpen).toBe(false);
    expect(host.updates).toBe(updatesBeforeRun + 1);

    // closePanels while editRunOpen clears runDraft too.
    ctrl.closePanels();
    expect(ctrl.editRunOpen).toBe(false);
    expect(ctrl.runDraft).toBe(null);
  });

  it("normalizes toggleEditRun fields, handles archived composer timestamps, and guards cancelEditRun focus", async () => {
    const { host, ctrl, setPayload } = setupController();
    const { spies } = attachFocusTargets(host, [
      { id: "jr-meta-name" },
      { attr: ["data-toggle-edit-run", "true"] },
    ]);

    // updateRunDraft is a no-op when runDraft is null.
    ctrl.updateRunDraft({ runName: "Ignored" });
    expect(ctrl.runDraft).toBe(null);

    const weirdRun = makeJournalRunSummary({
      run_name: null,
      cultivar: null,
      breeder: null,
      genetics_type: "  AUTOFLOWER  ",
      plant_count: Number.NaN,
      substrate_note: null,
      dry_yield_grams: Number.POSITIVE_INFINITY,
      expected_harvest_day: 65,
      harvest_slot_preference: "END_OF_DARK_PERIOD" as JournalRunSummary["harvest_slot_preference"],
    });
    host.setDeferred(true);
    ctrl.toggleEditRun(weirdRun);
    expect(ctrl.runDraft).toEqual({
      runName: "",
      cultivar: "",
      breeder: "",
      geneticsType: "autoflower",
      plantCount: "",
      substrateNote: "",
      dryYieldGrams: "",
      expectedHarvestDay: "65",
      harvestSlotPreference: "end_of_dark_period",
      runType: "standard",
      initialRunType: "standard",
      sourceMotherMode: "none",
      sourceMotherEntryId: "",
      sourceMotherRunId: "",
      sourceMotherLabel: "",
      hadSourceMother: false,
    });

    // Fallback normalization when values are unknown or null.
    ctrl.toggleEditRun(weirdRun);
    expect(ctrl.editRunOpen).toBe(false);
    expect(ctrl.runDraft).toBe(null);

    ctrl.toggleEditRun(
      makeJournalRunSummary({
        genetics_type: "landrace",
        harvest_slot_preference: undefined,
        expected_harvest_day: null,
      }),
    );
    expect(ctrl.runDraft?.geneticsType).toBe("photoperiod");
    expect(ctrl.runDraft?.harvestSlotPreference).toBe("any_time");
    expect(ctrl.runDraft?.expectedHarvestDay).toBe("");

    // cancelEditRun(true) focuses toggle button; cancelEditRun(false) skips focus.
    ctrl.cancelEditRun(true);
    host.flushUpdates();
    await flushMicrotasks();
    expect(spies.get('[data-toggle-edit-run="true"]')).toHaveBeenCalledTimes(1);

    ctrl.toggleEditRun(weirdRun);
    ctrl.cancelEditRun(false);
    host.flushUpdates();
    await flushMicrotasks();
    expect(spies.get('[data-toggle-edit-run="true"]')).toHaveBeenCalledTimes(1);

    // Archived run without finished_at falls back to started_at and clears photoMode.
    ctrl.photoMode = "capture";
    const archivedNoFinish = makeJournalRunSummary({
      status: "completed",
      finished_at: null,
      started_at: "2026-03-15T09:30:00Z",
    });
    ctrl.toggleComposer(archivedNoFinish);
    expect(ctrl.composerDraft.timestampLocal).toMatch(/^2026-03-15T\d{2}:\d{2}$/);
    expect(ctrl.photoMode).toBe("none");

    // Active run with live capture disabled clears stale photoMode on open.
    ctrl.closePanels();
    ctrl.photoMode = "capture";
    setPayload(makeJournalPayload({ can_capture_snapshot_now: false }));
    ctrl.toggleComposer(makeJournalRunSummary({ status: "active" }));
    expect(ctrl.photoMode).toBe("none");
  });

  it("cleans up busy flags on hostDisconnected and schedules a single update on hostConnected", async () => {
    const pending = createDeferred<unknown>();
    const { host, ctrl } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => (await pending.promise) as T,
      },
    });

    // Idle disconnect + reconnect does not trigger spurious updates.
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    expect(host.updates).toBe(0);

    // Start two concurrent mutations on distinct busy flags, then disconnect mid-flight.
    const activeRun = makeJournalRunSummary({ status: "active" });
    ctrl.toggleEditRun(activeRun);
    const pMeta = ctrl.saveRunMetadata(makeSubmitEvent());
    const pSnap = ctrl.captureSnapshotNow("camera.top");
    expect(ctrl.savingRun).toBe(true);
    expect(ctrl.capturingSnapshot).toBe(true);

    const updatesBeforeDisconnect = host.updates;
    host.isConnected = false;
    ctrl.hostDisconnected();
    expect(ctrl.savingRun).toBe(false);
    expect(ctrl.capturingSnapshot).toBe(false);
    expect(host.updates).toBe(updatesBeforeDisconnect);

    // First reconnect updates host once; second reconnect is a no-op.
    host.isConnected = true;
    ctrl.hostConnected();
    expect(host.updates).toBe(updatesBeforeDisconnect + 1);
    ctrl.hostConnected();
    expect(host.updates).toBe(updatesBeforeDisconnect + 1);

    // Settling detached promises produces zero side effects.
    pending.resolve({});
    await Promise.all([pMeta, pSnap]);
    expect(ctrl.savingRun).toBe(false);
    expect(ctrl.capturingSnapshot).toBe(false);
  });

  it("manages delete confirmation bars, clears active editingEntry, and ignores blank entry IDs", () => {
    const { host, ctrl } = setupController();
    const item = makeJournalTimelineItem({ entry_id: "e-1", content: "Note" });

    // Blank entryId is ignored; cancel when closed is a no-op.
    ctrl.toggleConfirmDeleteEntry("   ");
    expect(ctrl.confirmDeleteEntryId).toBe(null);
    ctrl.cancelConfirmDeleteEntry();
    expect(host.updates).toBe(0);

    // Opening confirm clears active editingEntry and responds to Escape when idle.
    ctrl.startEditEntry(item);
    expect(ctrl.editingEntry?.entryId).toBe("e-1");
    ctrl.toggleConfirmDeleteEntry("  e-1  ");
    expect(ctrl.editingEntry).toBe(null);
    expect(ctrl.confirmDeleteEntryId).toBe("e-1");

    // Busy updatingEntry blocks Escape dismissal.
    ctrl.updatingEntry = true;
    ctrl.handleConfirmKeydown(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(ctrl.confirmDeleteEntryId).toBe("e-1");

    // Explicit cancel works once idle.
    ctrl.updatingEntry = false;
    ctrl.cancelConfirmDeleteEntry();
    expect(ctrl.confirmDeleteEntryId).toBe(null);
  });
});

describe("JournalComposerController drafts, trichome_check, tags, photo modes, and prototype safety", () => {
  it("handles case-insensitive trichome_check across toggleDraftTag, commitDraftCustomTag, and startEditEntry", () => {
    const { ctrl, host } = setupController({
      payload: makeJournalPayload({
        preset_tags: [
          { id: "note", label: "Note", icon: "mdi:note-text-outline" },
          { id: "trichome_check", label: "Trichome Check", icon: "mdi:magnify" },
        ],
      }),
    });

    // Blank tag or missing editingEntry are no-ops.
    ctrl.toggleDraftTag("composer", "   ");
    ctrl.toggleDraftTag("edit", "TRICHOME_CHECK");
    ctrl.commitDraftCustomTag("edit");
    expect(host.updates).toBe(0);

    // Uppercase padded "TRICHOME_CHECK" in composer expands trichomes and seeds 10/75/15.
    ctrl.toggleDraftTag("composer", "  TRICHOME_CHECK  ");
    expect(ctrl.composerDraft.tags).toEqual(["note", "trichome_check"]);
    expect(ctrl.composerDraft.showTrichomes).toBe(true);
    expect(ctrl.composerDraft.trichomeClear).toBe("10");
    expect(ctrl.composerDraft.trichomeCloudy).toBe("75");
    expect(ctrl.composerDraft.trichomeAmber).toBe("15");

    // Customizing values and toggling tag off + back on preserves user values.
    ctrl.updateComposerDraft({ trichomeClear: "20", trichomeCloudy: "60", trichomeAmber: "20" });
    ctrl.toggleDraftTag("composer", "TRICHOME_CHECK");
    expect(ctrl.composerDraft.tags).toEqual(["note"]);
    ctrl.toggleDraftTag("composer", "Trichome_Check");
    expect(ctrl.composerDraft.trichomeClear).toBe("20");

    // Toggling trichomes manually with whitespace values seeds defaults; toggling off preserves.
    ctrl.updateComposerDraft({
      showTrichomes: false,
      trichomeClear: "  ",
      trichomeCloudy: "",
      trichomeAmber: "\t",
    });
    ctrl.toggleComposerTrichomes();
    expect(ctrl.composerDraft.showTrichomes).toBe(true);
    expect(ctrl.composerDraft.trichomeCloudy).toBe("75");
    ctrl.toggleComposerTrichomes();
    expect(ctrl.composerDraft.showTrichomes).toBe(false);
    ctrl.toggleComposerTrichomes();
    expect(ctrl.composerDraft.trichomeCloudy).toBe("75");

    // Committing localized preset label "Trichome Check" via customTagInput expands trichomes.
    ctrl.updateComposerDraft({
      tags: ["note"],
      showTrichomes: false,
      trichomeClear: "",
      trichomeCloudy: "",
      trichomeAmber: "",
      customTagInput: "  Trichome Check  ",
    });
    ctrl.commitDraftCustomTag("composer");
    expect(ctrl.composerDraft.tags).toEqual(["note", "trichome_check"]);
    expect(ctrl.composerDraft.customTagInput).toBe("");
    expect(ctrl.composerDraft.showTrichomes).toBe(true);
    expect(ctrl.composerDraft.trichomeClear).toBe("10");

    // Blank customTagInput is a no-op.
    const updatesBeforeBlank = host.updates;
    ctrl.updateComposerDraft({ customTagInput: "   " });
    ctrl.commitDraftCustomTag("composer");
    expect(host.updates).toBe(updatesBeforeBlank + 1);

    // At MAX_JOURNAL_TAGS cap, attempting to add TRICHOME_CHECK is a no-op and does NOT open trichomes.
    ctrl.updateComposerDraft({
      tags: Array.from({ length: MAX_JOURNAL_TAGS }, (_, idx) => `tag-${idx}`),
      showTrichomes: false,
    });
    const updatesAtCap = host.updates;
    ctrl.toggleDraftTag("composer", "TRICHOME_CHECK");
    expect(ctrl.composerDraft.tags).toHaveLength(MAX_JOURNAL_TAGS);
    expect(ctrl.composerDraft.showTrichomes).toBe(false);
    expect(host.updates).toBe(updatesAtCap);

    // startEditEntry recognizes uppercase/padded TRICHOME_CHECK without trichome_reading.
    ctrl.startEditEntry(
      makeJournalTimelineItem({
        entry_id: "e-tri",
        tags: ["  TRICHOME_CHECK  "],
        trichome_reading: null,
      }),
    );
    expect(ctrl.editingEntry?.showTrichomes).toBe(true);
    expect(ctrl.editingEntry?.hadTrichomeReading).toBe(false);

    // In edit mode, toggling TRICHOME_CHECK on expands showTrichomes without fabricating 10/75/15.
    ctrl.startEditEntry(
      makeJournalTimelineItem({
        entry_id: "e-plain",
        tags: ["note"],
        trichome_reading: null,
      }),
    );
    expect(ctrl.editingEntry?.showTrichomes).toBe(false);
    ctrl.toggleDraftTag("edit", "TRICHOME_CHECK");
    expect(ctrl.editingEntry?.showTrichomes).toBe(true);
    expect(ctrl.editingEntry?.trichomeClear).toBe("");
  });

  it("enforces photoMode, flowering dark-period guard, photo picker pagination, and backdate toggles", () => {
    const { ctrl, host, setPayload } = setupController();

    // Photo picker toggles open/closed and resets visible count only on open.
    ctrl.updateComposerDraft({ photoPickerVisibleCount: 48 });
    ctrl.toggleComposerPhotoPicker();
    expect(ctrl.composerDraft.photoPickerOpen).toBe(true);
    expect(ctrl.composerDraft.photoPickerVisibleCount).toBe(PHOTO_PICKER_PAGE_SIZE);
    ctrl.updateComposerDraft({ photoPickerVisibleCount: 72 });
    ctrl.toggleComposerPhotoPicker();
    expect(ctrl.composerDraft.photoPickerOpen).toBe(false);
    expect(ctrl.composerDraft.photoPickerVisibleCount).toBe(72);

    // Invalid runtime photoMode and redundant "none" are no-ops.
    const updatesBefore = host.updates;
    ctrl.setPhotoMode("upload" as unknown as PhotoAttachMode);
    ctrl.setPhotoMode("none");
    expect(host.updates).toBe(updatesBefore);

    // Valid "capture" during flowering daytime (is_lights_on: true, dark guard configured) is allowed.
    setPayload(
      makeJournalPayload({
        is_lights_on: true,
        dark_period_light_leak_guard: true,
        can_capture_snapshot_now: true,
      }),
    );
    ctrl.updateComposerDraft({ snapshotPaths: ["a.jpg"], photoPickerOpen: true });
    ctrl.setPhotoMode("capture");
    expect(ctrl.photoMode).toBe("capture");
    expect(ctrl.composerDraft.snapshotPaths).toEqual([]);
    expect(ctrl.composerDraft.photoPickerOpen).toBe(false);

    // Explicitly clearing capture back to "none" updates photoMode cleanly.
    ctrl.setPhotoMode("none");
    expect(ctrl.photoMode).toBe("none");
    ctrl.setPhotoMode("capture");
    expect(ctrl.photoMode).toBe("capture");

    // Fail-closed flowering dark-period guard blocks capture even if can_capture_snapshot_now is true!
    setPayload(
      makeJournalPayload({
        is_lights_on: false,
        dark_period_light_leak_guard: true,
        can_capture_snapshot_now: true,
      }),
    );
    ctrl.setPhotoMode("capture");
    expect(ctrl.photoMode).toBe("none");

    // Trying capture while blocked stays "none" without redundant updates.
    const updatesWhileBlocked = host.updates;
    ctrl.setPhotoMode("capture");
    expect(ctrl.photoMode).toBe("none");
    expect(host.updates).toBe(updatesWhileBlocked);

    // Backdated timestamp clears photoMode and prevents re-enabling capture.
    setPayload(makeJournalPayload({ can_capture_snapshot_now: true }));
    ctrl.setPhotoMode("capture");
    expect(ctrl.photoMode).toBe("capture");
    ctrl.setComposerTimestamp("   ");
    expect(ctrl.photoMode).toBe("capture");
    ctrl.setComposerTimestamp("2026-06-12T10:00");
    expect(ctrl.photoMode).toBe("none");
    ctrl.setPhotoMode("capture");
    expect(ctrl.photoMode).toBe("none");

    // toggleBackdate(true) clears timestamp on close; toggleBackdate(false) keeps it.
    ctrl.toggleBackdate(false);
    expect(ctrl.backdateOpen).toBe(true);
    ctrl.toggleBackdate(false);
    expect(ctrl.backdateOpen).toBe(false);
    expect(ctrl.composerDraft.timestampLocal).toBe("2026-06-12T10:00");
    ctrl.toggleBackdate(true);
    ctrl.toggleBackdate(true);
    expect(ctrl.composerDraft.timestampLocal).toBe("");

    // reconcilePhotoMode resets capture when lights turn off or run completes.
    ctrl.setPhotoMode("capture");
    expect(ctrl.photoMode).toBe("capture");
    ctrl.reconcilePhotoMode(makeJournalPayload({ can_capture_snapshot_now: true }));
    expect(ctrl.photoMode).toBe("capture");
    ctrl.reconcilePhotoMode(
      makeJournalPayload({
        selected_run: makeJournalRunSummary({ status: "completed" }),
        can_capture_snapshot_now: true,
      }),
    );
    expect(ctrl.photoMode).toBe("none");
  });

  it("validates snapshot paths, enforces photo cap, and uses Object.hasOwn for mediaTimelapseExclusions", () => {
    const protoSnaps: JournalSnapshotItem[] = [
      makeJournalSnapshotItem({
        file_path: "toString",
        source: "camera",
        exclude_from_timelapse: true,
      }),
      makeJournalSnapshotItem({
        file_path: "__proto__",
        source: "camera",
        exclude_from_timelapse: false,
      }),
      makeJournalSnapshotItem({
        file_path: "uploads/leaf.jpg",
        source: "upload",
        exclude_from_timelapse: false,
      }),
      ...Array.from({ length: MAX_JOURNAL_SNAPSHOT_PATHS + 1 }, (_, idx) =>
        makeJournalSnapshotItem({
          file_path: `snapshots/p${idx}.jpg`,
          source: "camera",
          exclude_from_timelapse: false,
        }),
      ),
    ];

    const { ctrl, host, setPayload } = setupController({
      payload: makeJournalPayload({ snapshots: protoSnaps }),
    });

    // Reject unsafe/blank paths in composer and edit modes.
    for (const badPath of ["", "   ", "///", "../secret.jpg", "a/../b.jpg", "a\\b.jpg", "a\0b"]) {
      ctrl.toggleDraftPhoto("composer", badPath);
      ctrl.toggleDraftPhoto("edit", badPath);
      ctrl.toggleEditMediaTimelapse(badPath);
    }
    expect(ctrl.composerDraft.snapshotPaths).toEqual([]);
    expect(host.updates).toBe(0);

    // Leading slash normalizes and toggles cleanly; enforces MAX_JOURNAL_SNAPSHOT_PATHS cap.
    ctrl.setPhotoMode("capture");
    ctrl.toggleDraftPhoto("composer", " /snapshots/p0.jpg ");
    expect(ctrl.photoMode).toBe("none");
    expect(ctrl.composerDraft.snapshotPaths).toEqual(["snapshots/p0.jpg"]);
    ctrl.toggleDraftPhoto("composer", "snapshots/p0.jpg");
    expect(ctrl.composerDraft.snapshotPaths).toEqual([]);

    for (let i = 0; i <= MAX_JOURNAL_SNAPSHOT_PATHS; i += 1) {
      ctrl.toggleDraftPhoto("composer", `snapshots/p${i}.jpg`);
    }
    expect(ctrl.composerDraft.snapshotPaths).toHaveLength(MAX_JOURNAL_SNAPSHOT_PATHS);

    // Edit photo toggling when not editing is a no-op.
    ctrl.toggleDraftPhoto("edit", "snapshots/p0.jpg");
    expect(ctrl.editingEntry).toBe(null);

    // startEditEntry ignores blank entry_id, deduplicates & filters unsafe media, and handles sparse fields.
    ctrl.startEditEntry(makeJournalTimelineItem({ entry_id: "   " }));
    expect(ctrl.editingEntry).toBe(null);
    ctrl.updateEditingEntry({ content: "ignored" });
    expect(ctrl.editingEntry).toBe(null);

    // cancelEditEntry(false) clears editingEntry without scheduling focus restoration.
    ctrl.startEditEntry(
      makeJournalTimelineItem({
        entry_id: "e-nomedia",
        media: undefined as unknown as JournalMediaItem[],
      }),
    );
    expect(ctrl.editingEntry?.snapshotPaths).toEqual([]);
    setPayload(null);
    ctrl.toggleDraftPhoto("edit", "snapshots/detached.jpg");
    expect(ctrl.editingEntry?.snapshotPaths).toEqual(["snapshots/detached.jpg"]);
    ctrl.cancelEditEntry();
    expect(ctrl.editingEntry).toBe(null);

    setPayload(makeJournalPayload({ snapshots: protoSnaps }));
    ctrl.startEditEntry(
      makeJournalTimelineItem({
        entry_id: "  e-proto  ",
        tags: undefined as unknown as string[],
        title: undefined as unknown as string,
        content: undefined as unknown as string,
        trichome_reading: { clear_pct: Number.NaN, cloudy_pct: 50, amber_pct: 50 },
        media: [
          makeJournalMediaItem({ file_path: "../bad.jpg", source: "camera" }),
          makeJournalMediaItem({
            file_path: " /snapshots/p0.jpg ",
            source: "camera",
            exclude_from_timelapse: true,
          }),
          makeJournalMediaItem({ file_path: "snapshots/p0.jpg", source: "camera" }),
          makeJournalMediaItem({ file_path: "uploads/leaf.jpg", source: "upload" }),
        ],
      }),
    );
    expect(ctrl.editingEntry?.entryId).toBe("e-proto");
    expect(ctrl.editingEntry?.snapshotPaths).toEqual(["snapshots/p0.jpg", "uploads/leaf.jpg"]);
    expect(ctrl.editingEntry?.trichomeClear).toBe("");
    expect(ctrl.editingEntry?.mediaTimelapseExclusions).toEqual({ "snapshots/p0.jpg": true });

    // Attaching prototype-named camera snapshots ("toString", "__proto__") uses Object.hasOwn + defineProperty.
    ctrl.toggleDraftPhoto("edit", "toString");
    ctrl.toggleDraftPhoto("edit", "__proto__");
    const excl = ctrl.editingEntry?.mediaTimelapseExclusions ?? {};
    expect(Object.hasOwn(excl, "toString")).toBe(true);
    expect(excl.toString).toBe(true);
    expect(Object.hasOwn(excl, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(excl, "__proto__")?.value).toBe(false);
    expect(Object.getPrototypeOf(excl)).toBe(Object.prototype);

    // Toggling an unset prototype key ("constructor") starts from false -> true (never Boolean(Function)).
    ctrl.toggleEditMediaTimelapse("constructor");
    expect(Object.hasOwn(ctrl.editingEntry?.mediaTimelapseExclusions ?? {}, "constructor")).toBe(
      true,
    );
    expect(ctrl.editingEntry?.mediaTimelapseExclusions.constructor).toBe(true);
    ctrl.toggleEditMediaTimelapse("constructor");
    expect(ctrl.editingEntry?.mediaTimelapseExclusions.constructor).toBe(false);

    // Unlinking and re-attaching a photo preserves its existing own timelapse flag.
    ctrl.toggleDraftPhoto("edit", "toString");
    ctrl.toggleEditMediaTimelapse("toString");
    expect(ctrl.editingEntry?.mediaTimelapseExclusions.toString).toBe(false);
    ctrl.toggleDraftPhoto("edit", "toString");
    expect(ctrl.editingEntry?.mediaTimelapseExclusions.toString).toBe(false);

    // Attaching a non-camera upload snapshot does not add an exclusion flag; edit cap stops at 8.
    ctrl.toggleDraftPhoto("edit", "uploads/leaf.jpg");
    ctrl.toggleDraftPhoto("edit", "uploads/leaf.jpg");
    expect(
      Object.hasOwn(ctrl.editingEntry?.mediaTimelapseExclusions ?? {}, "uploads/leaf.jpg"),
    ).toBe(false);

    for (let i = 1; i <= MAX_JOURNAL_SNAPSHOT_PATHS; i += 1) {
      ctrl.toggleDraftPhoto("edit", `snapshots/p${i}.jpg`);
    }
    expect(ctrl.editingEntry?.snapshotPaths).toHaveLength(MAX_JOURNAL_SNAPSHOT_PATHS);

    // cancelEditEntry(true) restores focus cleanly and respects focus sequencing.
    const { spies } = attachFocusTargets(host, [{ attr: ["data-entry-menu-toggle", "e-proto"] }]);
    host.setDeferred(true);
    ctrl.cancelEditEntry(true);
    host.flushUpdates();
    expect(ctrl.editingEntry).toBe(null);
    return flushMicrotasks().then(() => {
      expect(spies.get('[data-entry-menu-toggle="e-proto"]')).toHaveBeenCalledTimes(1);
    });
  });

  it("reconciles deleted entries, preserves own upload media, prunes stale exclusions, and skips no-op updates", () => {
    const { ctrl, host } = setupController();
    const camSnap = makeJournalSnapshotItem({ file_path: "snapshots/cam.jpg", source: "camera" });
    const droppedSnap = makeJournalSnapshotItem({
      file_path: "snapshots/dropped.jpg",
      source: "camera",
    });
    const uploadItem = makeJournalTimelineItem({
      entry_id: "e-up",
      media: [
        makeJournalMediaItem({ file_path: "uploads/leaf.jpg", source: "upload" }),
        makeJournalMediaItem({ file_path: "snapshots/cam.jpg", source: "camera" }),
        makeJournalMediaItem({ file_path: "snapshots/dropped.jpg", source: "camera" }),
      ],
    });

    ctrl.startEditEntry(uploadItem);
    ctrl.toggleDraftPhoto("composer", "snapshots/cam.jpg");
    ctrl.toggleDraftPhoto("composer", "snapshots/dropped.jpg");
    ctrl.toggleConfirmDeleteEntry("e-other");
    ctrl.startEditEntry(uploadItem);
    ctrl.toggleEditMediaTimelapse("snapshots/cam.jpg");
    ctrl.toggleEditMediaTimelapse("snapshots/dropped.jpg");

    // Reconcile when everything is still valid -> no-op (zero extra updates).
    const updatesBeforeNoop = host.updates;
    ctrl.reconcile(
      [camSnap, droppedSnap, makeJournalSnapshotItem({ file_path: "../ignored.jpg" })],
      [uploadItem],
    );
    expect(host.updates).toBe(updatesBeforeNoop);

    // Drop snapshots/dropped.jpg from both snapshots and uploadItem; keep uploads/leaf.jpg only on uploadItem.
    const updatedItem = makeJournalTimelineItem({
      entry_id: "e-up",
      media: [
        makeJournalMediaItem({ file_path: "uploads/leaf.jpg", source: "upload" }),
        makeJournalMediaItem({ file_path: "../bad.jpg", source: "upload" }),
      ],
    });
    ctrl.reconcile([camSnap], [updatedItem]);
    expect(ctrl.composerDraft.snapshotPaths).toEqual(["snapshots/cam.jpg"]);
    expect(ctrl.editingEntry?.snapshotPaths).toEqual(["uploads/leaf.jpg", "snapshots/cam.jpg"]);
    expect(ctrl.editingEntry?.mediaTimelapseExclusions).toEqual({ "snapshots/cam.jpg": true });

    // Reconcile with sparse item lacking media array does not throw.
    ctrl.reconcile(
      [camSnap],
      [
        makeJournalTimelineItem({
          entry_id: "e-up",
          media: undefined as unknown as JournalMediaItem[],
        }),
      ],
    );
    expect(ctrl.editingEntry?.snapshotPaths).toEqual(["snapshots/cam.jpg"]);

    // Removing the edited entry from timeline closes editingEntry and deletes stale confirmation.
    ctrl.toggleConfirmDeleteEntry("e-gone");
    ctrl.startEditEntry(updatedItem);
    ctrl.reconcile([camSnap], []);
    expect(ctrl.editingEntry).toBe(null);
    expect(ctrl.confirmDeleteEntryId).toBe(null);
  });
});

describe("JournalComposerController removeMediaFromEntry deduplication with classifyPhotoRemoval", () => {
  it("delegates shared/keep/permanent classification cleanly and handles bare shared entries via deleteEntry", async () => {
    const sharedPath = "snapshots/shared.jpg";
    const keepPath = "snapshots/keep.jpg";
    const barePath = "snapshots/bare.jpg";
    const timeline: JournalTimelineItem[] = [
      makeJournalTimelineItem({
        entry_id: "e-shared-bare",
        tags: ["snapshot"],
        content: "",
        media: [makeJournalMediaItem({ file_path: sharedPath })],
      }),
      makeJournalTimelineItem({
        entry_id: "e-shared-rich",
        tags: ["note"],
        content: "Shared with caption",
        media: [
          makeJournalMediaItem({ file_path: sharedPath }),
          makeJournalMediaItem({ file_path: "snapshots/second.jpg" }),
        ],
      }),
      makeJournalTimelineItem({
        entry_id: "e-keep-only",
        tags: ["note"],
        content: "Keep me",
        media: [makeJournalMediaItem({ file_path: keepPath })],
      }),
      makeJournalTimelineItem({
        entry_id: "e-bare-only",
        tags: ["snapshot"],
        content: "",
        media: [makeJournalMediaItem({ file_path: barePath })],
      }),
    ];

    const { host, ctrl, wsCalls, removedMedia } = setupController({
      payload: makeJournalPayload({ timeline }),
    });
    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });

    // Reject blank/invalid inputs or busy states without touching HA.
    await ctrl.removeMediaFromEntry("   ", sharedPath);
    await ctrl.removeMediaFromEntry("e-keep-only", "../evil.jpg");
    ctrl.updatingEntry = true;
    await ctrl.removeMediaFromEntry("e-keep-only", keepPath);
    ctrl.updatingEntry = false;
    ctrl.submitting = true;
    await ctrl.removeMediaFromEntry("e-keep-only", keepPath);
    ctrl.submitting = false;
    expect(wsCalls).toHaveLength(0);

    // 1) Shared photo on BARE entry -> deletes the empty entry with "Photo removed from entry." toast.
    await ctrl.removeMediaFromEntry(" e-shared-bare ", ` /${sharedPath} `);
    expect(wsCalls.at(-1)).toMatchObject({
      service: "delete_journal_entry",
      service_data: { entry_id: "e-shared-bare" },
    });
    expect(toasts.at(-1)).toBe(JOURNAL_CARD_I18N.en.snapshot_unlinked);
    expect(removedMedia.at(-1)).toBe(sharedPath);

    // 2) Shared photo on RICH entry -> patches remaining snapshotPaths with unlink toast.
    await ctrl.removeMediaFromEntry("e-shared-rich", sharedPath);
    expect(wsCalls.at(-1)).toMatchObject({
      service: "update_journal_entry",
      service_data: { entry_id: "e-shared-rich", snapshot_paths: ["snapshots/second.jpg"] },
    });
    expect(toasts.at(-1)).toBe(JOURNAL_CARD_I18N.en.snapshot_unlinked);

    // 3) Non-shared photo on entry with text -> patches snapshot_paths: [] with delete toast.
    await ctrl.removeMediaFromEntry("e-keep-only", keepPath);
    expect(wsCalls.at(-1)).toMatchObject({
      service: "update_journal_entry",
      service_data: { entry_id: "e-keep-only", snapshot_paths: [] },
    });
    expect(toasts.at(-1)).toBe(JOURNAL_CARD_I18N.en.snapshot_deleted);

    // 4) Non-shared photo on bare entry -> deletes entry with delete toast.
    await ctrl.removeMediaFromEntry("e-bare-only", barePath);
    expect(wsCalls.at(-1)).toMatchObject({
      service: "delete_journal_entry",
      service_data: { entry_id: "e-bare-only" },
    });
    expect(toasts.at(-1)).toBe(JOURNAL_CARD_I18N.en.snapshot_deleted);

    // 5) Missing timeline / sparse payload entry -> falls back to deleteEntry.
    await ctrl.removeMediaFromEntry("e-missing", "snapshots/orphan.jpg");
    expect(wsCalls.at(-1)).toMatchObject({
      service: "delete_journal_entry",
      service_data: { entry_id: "e-missing" },
    });

    // 6) Entry with undefined media yet text present still patches safely.
    const sparse = setupController({
      payload: makeJournalPayload({
        timeline: [
          makeJournalTimelineItem({
            entry_id: "e-sparse",
            content: "Keep",
            media: undefined as unknown as JournalMediaItem[],
          }),
        ],
      }),
    });
    await sparse.ctrl.removeMediaFromEntry("e-sparse", "snapshots/x.jpg");
    expect(sparse.wsCalls.at(-1)).toMatchObject({
      service: "update_journal_entry",
      service_data: { entry_id: "e-sparse", snapshot_paths: [] },
    });

    // 7) Null payload exits safely inside deleteEntry without crashing.
    const emptyCtx = setupController({ payload: null });
    await emptyCtx.ctrl.removeMediaFromEntry("e-none", "snapshots/x.jpg");
    expect(emptyCtx.wsCalls).toHaveLength(0);
  });
});

describe("JournalComposerController mutation validation parity and toast/error contracts", () => {
  it("guards _resolveContext across missing/malformed hass, payload, run, entity, and archived run_id", async () => {
    const { ctrl, wsCalls, setHass, setPayload } = setupController({
      fallbackEntity: "   ",
    });

    const runAllNoops = async () => {
      await ctrl.saveRunMetadata(makeSubmitEvent());
      await ctrl.submitEntry(makeSubmitEvent());
      await ctrl.saveEntryEdit(makeSubmitEvent());
      expect(await ctrl.deleteEntry("e-1")).toBe(false);
      await ctrl.patchEntry("e-1", { starred: true });
      await ctrl.captureSnapshotNow();
    };

    // Missing hass
    setHass(null);
    await runAllNoops();
    setHass({
      language: "en",
      callWS: async <T = unknown>(msg: Record<string, unknown>) => {
        wsCalls.push(msg);
        return {} as T;
      },
    });

    // Null / malformed payload / missing selected_run / blank entity
    for (const badPayload of [
      null,
      "malformed" as unknown as JournalPayload,
      makeJournalPayload({ selected_run: undefined }),
      makeJournalPayload({ selected_run: "bad" as unknown as JournalRunSummary }),
      makeJournalPayload({ status_entity_id: "   " }),
    ]) {
      setPayload(badPayload);
      await runAllNoops();
    }

    // Archived run with blank or "current" run_id refuses all mutations so active run is never overwritten.
    for (const badArchivedRunId of ["", "   ", "current", "CURRENT"]) {
      const badArchived = makeJournalRunSummary({
        status: "completed",
        run_id: badArchivedRunId,
        selector: "archived-sel",
      });
      setPayload(makeJournalPayload({ selected_run: badArchived }));
      ctrl.toggleEditRun(badArchived);
      ctrl.updateComposerDraft({ content: "Archived note" });
      ctrl.startEditEntry(makeJournalTimelineItem({ entry_id: "e-1", content: "Note" }));
      await runAllNoops();
    }

    expect(wsCalls).toHaveLength(0);
  });

  it("falls back to getFallbackEntity and run.run_id selector, and validates submit/edit/patch/capture inputs", async () => {
    const { host, ctrl, wsCalls, feedbackCalls, reloadCalls, setPayload } = setupController({
      fallbackEntity: "  sensor.fallback_box  ",
      payload: makeJournalPayload({
        status_entity_id: "   ",
        selected_run: makeJournalRunSummary({
          run_id: "run-009",
          selector: "   ",
          status: "active",
        }),
      }),
    });
    const hostToasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      hostToasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });

    // Empty patch and blank-key-only timelapse patch are no-ops.
    await ctrl.patchEntry("e-1", {});
    await ctrl.patchEntry("e-1", { mediaExcludeFromTimelapse: { "   ": true } });
    await ctrl.patchEntry("   ", { starred: true });
    expect(wsCalls).toHaveLength(0);

    // Valid mediaExcludeFromTimelapse patch calls HA using fallback entity & run_id selector.
    await ctrl.patchEntry("e-1", {
      mediaExcludeFromTimelapse: { "snapshots/a.jpg": true },
    });
    expect(wsCalls).toHaveLength(1);
    expect(wsCalls[0].target).toEqual({ entity_id: "sensor.fallback_box" });
    expect(reloadCalls).toEqual(["run-009"]);
    expect(hostToasts.at(-1)).toBe(JOURNAL_CARD_I18N.en.entry_updated);

    // Blank toastMessage falls back cleanly to default localized message.
    await ctrl.patchEntry("e-1", { content: "Updated" }, undefined, "   ");
    expect(hostToasts.at(-1)).toBe(JOURNAL_CARD_I18N.en.entry_updated);

    // submitEntry: enforces dark-period fail-closed guard even if photoMode was forced to "capture".
    setPayload(
      makeJournalPayload({
        is_lights_on: false,
        dark_period_light_leak_guard: true,
        can_capture_snapshot_now: true,
      }),
    );
    ctrl.photoMode = "capture";
    ctrl.updateComposerDraft({ title: "", content: "", snapshotPaths: [] });
    await ctrl.submitEntry(makeSubmitEvent());
    await ctrl.captureSnapshotNow("camera.top");
    expect(wsCalls).toHaveLength(2);

    // submitEntry: invalid trichomes rejected before calling HA; invalid backdate timestamp surfaces error via feedback.
    setPayload(makeJournalPayload({ can_capture_snapshot_now: true }));
    ctrl.updateComposerDraft({
      content: "Check",
      showTrichomes: true,
      trichomeClear: "10",
      trichomeCloudy: "10",
      trichomeAmber: "10",
    });
    await ctrl.submitEntry(makeSubmitEvent());
    expect(wsCalls).toHaveLength(2);

    ctrl.updateComposerDraft({
      content: "Backdate typo",
      showTrichomes: false,
      timestampLocal: "2026-02-31T12:00",
    });
    await ctrl.submitEntry(makeSubmitEvent());
    expect(wsCalls).toHaveLength(2);
    expect(feedbackCalls.at(-1)?.kind).toBe("is-error");
    expect(feedbackCalls.at(-1)?.text).toContain("Invalid journal timestamp");

    // submitEntry: live photo-only entry succeeds when active and lights on; sanitizes tags/paths.
    ctrl.updateComposerDraft({
      title: "",
      content: "",
      tags: ["  NOTE  ", "note", "", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"],
      customTagInput: "",
      timestampLocal: "",
      snapshotPaths: ["../bad.jpg", "   "],
    });
    ctrl.photoMode = "capture";
    await ctrl.submitEntry(makeSubmitEvent());
    expect(wsCalls).toHaveLength(3);
    expect(wsCalls[2].service_data).toMatchObject({
      attach_snapshot: true,
      tags: ["note", "t2", "t3", "t4", "t5", "t6", "t7", "t8"],
    });

    // saveEntryEdit: guards blank entryId, invalid trichomes, and allows clearing trichomes when content exists.
    ctrl.startEditEntry(
      makeJournalTimelineItem({
        entry_id: "e-edit",
        content: "Original",
        trichome_reading: { clear_pct: 10, cloudy_pct: 80, amber_pct: 10 },
      }),
    );
    ctrl.updateEditingEntry({ entryId: "   " });
    await ctrl.saveEntryEdit(makeSubmitEvent());
    expect(wsCalls).toHaveLength(3);

    ctrl.updateEditingEntry({ entryId: "e-edit", trichomeAmber: "99" });
    await ctrl.saveEntryEdit(makeSubmitEvent());
    expect(wsCalls).toHaveLength(3);

    ctrl.updateEditingEntry({
      trichomeClear: "",
      trichomeCloudy: "",
      trichomeAmber: "",
      content: "Cleared trichomes",
      snapshotPaths: [
        "a.jpg",
        "a.jpg",
        "b.jpg",
        "c.jpg",
        "d.jpg",
        "e.jpg",
        "f.jpg",
        "g.jpg",
        "h.jpg",
        "i.jpg",
      ],
    });
    await ctrl.saveEntryEdit(makeSubmitEvent());
    expect(wsCalls).toHaveLength(4);
    expect(wsCalls[3].service_data).toMatchObject({
      entry_id: "e-edit",
      content: "Cleared trichomes",
      trichome_clear_pct: null,
      trichome_cloudy_pct: null,
      trichome_amber_pct: null,
      snapshot_paths: ["a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg", "f.jpg", "g.jpg", "h.jpg"],
    });

    // deleteEntry closes matching editingEntry and uses default toast when toastMessage is blank.
    ctrl.startEditEntry(makeJournalTimelineItem({ entry_id: "e-del", content: "To delete" }));
    const deleted = await ctrl.deleteEntry("e-del", "   ");
    expect(deleted).toBe(true);
    expect(ctrl.editingEntry).toBe(null);
    expect(hostToasts.at(-1)).toBe(JOURNAL_CARD_I18N.en.entry_deleted);

    // Busy guards block overlapping submitEntry / saveEntryEdit / patchEntry / deleteEntry / captureSnapshotNow.
    ctrl.updatingEntry = true;
    ctrl.updateComposerDraft({ content: "Blocked" });
    await ctrl.submitEntry(makeSubmitEvent());
    ctrl.startEditEntry(makeJournalTimelineItem({ entry_id: "e-b", content: "Blocked" }));
    await ctrl.saveEntryEdit(makeSubmitEvent());
    expect(await ctrl.deleteEntry("e-b")).toBe(false);
    await ctrl.patchEntry("e-b", { starred: true });
    ctrl.updatingEntry = false;

    ctrl.capturingSnapshot = true;
    await ctrl.captureSnapshotNow();
    ctrl.capturingSnapshot = false;
    expect(wsCalls).toHaveLength(5);
  });

  it("handles skipped_backdated toast outcome on submitEntry and verifies host toast dispatch", async () => {
    const { host, ctrl } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() =>
          ({ response: { entry: { snapshot_status: "skipped_backdated" } } }) as T,
      },
    });
    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });

    ctrl.updateComposerDraft({ content: "Backdated note" });
    await ctrl.submitEntry(makeSubmitEvent());
    expect(toasts).toEqual([JOURNAL_CARD_I18N.en.saved_backdated]);
  });
});

describe("JournalComposerController async races, busy-flag safety, and error routing", () => {
  it("never leaks busy flags on sync throws and aborts before execute when setFeedback resets", async () => {
    const callWsSpy = vi.fn(async () => ({}));
    let ctrlRef!: JournalComposerController;

    // 1) setFeedback throws synchronously -> busy flag is still released in finally.
    const throwing = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => (await callWsSpy()) as T,
      },
      options: {
        setFeedback: () => {
          throw new Error("feedback boom");
        },
      },
    });
    throwing.ctrl.updateComposerDraft({ content: "Note" });
    await expect(throwing.ctrl.submitEntry(makeSubmitEvent())).rejects.toThrow("feedback boom");
    expect(throwing.ctrl.submitting).toBe(false);
    expect(callWsSpy).not.toHaveBeenCalled();

    // 2) setFeedback synchronously calls reset() -> aborts before calling execute().
    const resetting = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => (await callWsSpy()) as T,
      },
      options: {
        setFeedback: () => {
          ctrlRef.reset();
        },
      },
    });
    ctrlRef = resetting.ctrl;
    resetting.ctrl.updateComposerDraft({ content: "Note" });
    await resetting.ctrl.submitEntry(makeSubmitEvent());
    expect(resetting.ctrl.submitting).toBe(false);
    expect(callWsSpy).not.toHaveBeenCalled();
  });

  it("suppresses stale success/error after reset() without actionGen bump and preserves active mutations", async () => {
    const first = createDeferred<unknown>();
    const second = createDeferred<unknown>();
    const queue = [first, second];
    const { host, ctrl, feedbackCalls, reloadCalls } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => (await queue.shift()?.promise) as T,
      },
    });
    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });

    ctrl.updateComposerDraft({ content: "First" });
    const p1 = ctrl.submitEntry(makeSubmitEvent());
    expect(ctrl.submitting).toBe(true);

    // Reset invalidates p1 even though no external actionGen exists.
    ctrl.reset();
    expect(ctrl.submitting).toBe(false);

    ctrl.updateComposerDraft({ content: "Second" });
    const p2 = ctrl.submitEntry(makeSubmitEvent());
    expect(ctrl.submitting).toBe(true);

    // Stale p1 rejects: must not set feedback or clear p2's busy flag.
    first.reject(new Error("Stale failure"));
    await p1;
    expect(ctrl.submitting).toBe(true);
    expect(feedbackCalls.filter((f) => f.kind === "is-error")).toEqual([]);

    // Active p2 resolves cleanly.
    second.resolve({ response: { entry: { snapshot_status: "none" } } });
    await p2;
    expect(ctrl.submitting).toBe(false);
    expect(toasts).toEqual([JOURNAL_CARD_I18N.en.saved_ok]);
    expect(reloadCalls).toHaveLength(1);
  });

  it("handles NaN/changing actionGen without deadlocking busy flags and guards disconnected/inactive targets", async () => {
    let actionGen = Number.NaN;
    let activeTarget = true;
    const pendingList: Array<Deferred<unknown>> = [];
    const { host, ctrl, feedbackCalls, reloadCalls } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => {
          const d = createDeferred<unknown>();
          pendingList.push(d);
          return (await d.promise) as T;
        },
      },
      options: {
        getActionGen: () => actionGen,
        isActiveMutationTarget: () => activeTarget,
      },
    });
    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });

    // Disconnected host or inactive target at entry returns false immediately.
    host.isConnected = false;
    expect(await ctrl.deleteEntry("e-1")).toBe(false);
    host.isConnected = true;
    activeTarget = false;
    expect(await ctrl.deleteEntry("e-1")).toBe(false);
    activeTarget = true;
    expect(pendingList).toHaveLength(0);

    // Unchanged NaN actionGen matches via Object.is.
    const pNan = ctrl.deleteEntry("e-1");
    pendingList.shift()?.resolve({});
    expect(await pNan).toBe(true);
    expect(ctrl.submitting).toBe(false);
    expect(toasts).toHaveLength(1);

    // Changing actionGen mid-flight WITHOUT reset(): suppresses stale success AND releases busy flag!
    actionGen = Number.POSITIVE_INFINITY;
    const pStaleOk = ctrl.deleteEntry("e-2");
    actionGen = Number.NEGATIVE_INFINITY;
    pendingList.shift()?.resolve({});
    expect(await pStaleOk).toBe(false);
    expect(ctrl.submitting).toBe(false);
    expect(toasts).toHaveLength(1);
    expect(reloadCalls).toHaveLength(1);

    // Changing actionGen mid-flight on rejection WITHOUT reset(): suppresses stale error AND releases busy flag!
    const pStaleErr = ctrl.deleteEntry("e-3");
    actionGen = 42;
    pendingList.shift()?.reject(new Error("Stale reject"));
    expect(await pStaleErr).toBe(false);
    expect(ctrl.submitting).toBe(false);
    expect(feedbackCalls.filter((f) => f.kind === "is-error")).toEqual([]);

    // Host detached mid-flight without calling hostDisconnected(): skips requestUpdate in finally.
    const pDetached = ctrl.captureSnapshotNow();
    const updatesBeforeDetach = host.updates;
    host.isConnected = false;
    pendingList.shift()?.resolve({});
    await pDetached;
    expect(ctrl.capturingSnapshot).toBe(false);
    expect(host.updates).toBe(updatesBeforeDetach);
  });

  it("handles onSuccess re-entrant reset, reloadRun rejections, lightbox error routing, and DE fallback language", async () => {
    let ctrlRef!: JournalComposerController;

    // 1) onSuccess synchronously calling reset() skips stale reloadRun.
    const reentrant = setupController();
    ctrlRef = reentrant.ctrl;
    await reentrant.ctrl.patchEntry("e-1", { starred: true }, () => {
      ctrlRef.reset();
    });
    expect(reentrant.reloadCalls).toEqual([]);
    expect(reentrant.ctrl.updatingEntry).toBe(false);

    // 2) reloadRun throwing after confirmed write does NOT surface a bogus error banner.
    const reloadFail = setupController({
      options: {
        reloadRun: async () => {
          throw new Error("WS reload glitch");
        },
      },
    });
    const ok = await reloadFail.ctrl.deleteEntry("e-1");
    expect(ok).toBe(true);
    expect(reloadFail.feedbackCalls).toEqual([{ text: "", kind: "" }]);
    expect(reloadFail.ctrl.submitting).toBe(false);

    // 3) routeErrorToLightbox routes to Lightbox when open, and falls back to card feedback with German fallback lang.
    const deErr = setupController({
      lang: "   ",
      labels: JOURNAL_CARD_I18N.de,
      hass: {
        language: "de",
        callWS: async () => {
          throw {};
        },
      },
    });
    deErr.setLightboxOpen(true);
    await deErr.ctrl.patchEntry("e-1", { starred: true });
    expect(deErr.lightboxErrors).toEqual(["", "Speichern fehlgeschlagen: Unbekannter Fehler"]);
    expect(deErr.feedbackCalls).toEqual([{ text: "", kind: "" }]);

    deErr.setLightboxOpen(false);
    await deErr.ctrl.patchEntry("e-1", { starred: true });
    expect(deErr.feedbackCalls.at(-1)).toEqual({
      text: "Speichern fehlgeschlagen: Unbekannter Fehler",
      kind: "is-error",
    });

    // Without setLightboxActionError callback, error falls back to setFeedback even if lightbox is open.
    const noLbSetter = setupController({
      hass: {
        language: "en",
        callWS: async () => {
          throw new Error("Patch denied");
        },
      },
      options: {
        isLightboxOpen: () => true,
        setLightboxActionError: undefined,
      },
    });
    await noLbSetter.ctrl.patchEntry("e-1", { starred: true });
    expect(noLbSetter.feedbackCalls.at(-1)).toEqual({
      text: "Save failed: Patch denied",
      kind: "is-error",
    });
  });
});
