import type { ReactiveController, ReactiveControllerHost } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  JournalLightboxController,
  type JournalLightboxOptions,
} from "../src/cards/journal/lightbox_controller.ts";
import { JOURNAL_CARD_I18N } from "../src/generated/i18n/journal_card.ts";
import type {
  JournalCameraMeta,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../src/types.ts";
import {
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalRunSummary,
  makeJournalTimelineItem,
} from "./fixtures/payloads.ts";

class MockHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;
  private _deferred = false;
  private _resolvers: Array<(value: boolean) => void> = [];

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    this.controllers = this.controllers.filter((item) => item !== controller);
  }

  requestUpdate(): void {
    this.updates += 1;
  }

  setDeferred(deferred: boolean): void {
    this._deferred = deferred;
  }

  flushUpdates(): void {
    const pending = this._resolvers.splice(0);
    for (const resolve of pending) {
      resolve(true);
    }
  }

  get updateComplete(): Promise<boolean> {
    if (!this._deferred) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      this._resolvers.push(resolve);
    });
  }
}

interface LightboxDomFixture {
  host: MockHost;
  container: HTMLDivElement;
  shadow: ShadowRoot;
  dialog: HTMLDialogElement;
  triggerBtn: HTMLButtonElement;
  fallbackBtn: HTMLButtonElement;
  closeBtn: HTMLButtonElement;
  starBtn: HTMLButtonElement;
  deleteBtn: HTMLButtonElement;
  confirmBar: HTMLDivElement;
  confirmCancelBtn: HTMLButtonElement;
  errorBanner: HTMLDivElement;
  errorDismissBtn: HTMLButtonElement;
  captionForm: HTMLFormElement;
  captionInput: HTMLInputElement;
  navBar: HTMLDivElement;
  prevBtn: HTMLButtonElement;
  nextBtn: HTMLButtonElement;
  focused: string[];
  cleanup: () => void;
}

function setActiveElement(target: object, element: Element | null): void {
  Object.defineProperty(target, "activeElement", {
    configurable: true,
    get: () => element,
  });
}

function createLightboxDomFixture(): LightboxDomFixture {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });

  const triggerBtn = document.createElement("button");
  const fallbackBtn = document.createElement("button");
  fallbackBtn.id = "jr-run-select";

  const dialog = document.createElement("dialog");
  dialog.className = "kc-lightbox-dialog jr-lightbox-dialog";

  const starBtn = document.createElement("button");
  starBtn.setAttribute("data-lightbox-star", "true");

  const deleteBtn = document.createElement("button");
  deleteBtn.setAttribute("data-lightbox-delete", "true");

  const closeBtn = document.createElement("button");
  closeBtn.setAttribute("data-close-lightbox", "true");

  const errorBanner = document.createElement("div");
  errorBanner.setAttribute("data-lightbox-action-error", "true");
  const errorDismissBtn = document.createElement("button");
  errorDismissBtn.setAttribute("data-dismiss-lightbox-error", "true");
  errorBanner.append(errorDismissBtn);

  const confirmBar = document.createElement("div");
  confirmBar.setAttribute("data-confirm-lightbox-delete", "true");
  const confirmCancelBtn = document.createElement("button");
  confirmCancelBtn.setAttribute("data-confirm-lightbox-cancel", "true");
  confirmBar.append(confirmCancelBtn);

  const captionForm = document.createElement("form");
  captionForm.setAttribute("data-lightbox-caption-form", "true");
  const captionInput = document.createElement("input");
  captionInput.setAttribute("data-lightbox-note-input", "true");
  captionForm.append(captionInput);

  const navBar = document.createElement("div");
  navBar.className = "jr-lightbox-nav";
  const prevBtn = document.createElement("button");
  prevBtn.setAttribute("data-lightbox-prev", "true");
  const nextBtn = document.createElement("button");
  nextBtn.setAttribute("data-lightbox-next", "true");
  navBar.append(prevBtn, nextBtn);

  dialog.append(starBtn, deleteBtn, closeBtn, errorBanner, confirmBar, captionForm, navBar);
  shadow.append(triggerBtn, fallbackBtn, dialog);
  document.body.appendChild(container);

  const focused: string[] = [];
  const trackFocus = (el: HTMLElement, name: string): void => {
    el.focus = () => {
      focused.push(name);
      setActiveElement(shadow, el);
    };
  };
  trackFocus(triggerBtn, "trigger");
  trackFocus(fallbackBtn, "fallback");
  trackFocus(closeBtn, "close");
  trackFocus(starBtn, "star");
  trackFocus(deleteBtn, "delete");
  trackFocus(confirmCancelBtn, "confirm-cancel");
  trackFocus(errorDismissBtn, "error-dismiss");
  trackFocus(captionInput, "caption-input");
  trackFocus(prevBtn, "prev");
  trackFocus(nextBtn, "next");

  const host = new MockHost();
  host.shadowRoot = shadow;

  return {
    host,
    container,
    shadow,
    dialog,
    triggerBtn,
    fallbackBtn,
    closeBtn,
    starBtn,
    deleteBtn,
    confirmBar,
    confirmCancelBtn,
    errorBanner,
    errorDismissBtn,
    captionForm,
    captionInput,
    navBar,
    prevBtn,
    nextBtn,
    focused,
    cleanup: () => {
      container.remove();
    },
  };
}

function makeSnap(overrides: Partial<JournalSnapshotItem> = {}): JournalSnapshotItem {
  return {
    entry_id: "entry-1",
    captured_at: "2026-06-14T12:00:00+00:00",
    file_path: "snapshots/main/day014.jpg",
    image_url: "/api/kraut_control/snapshots/e1/day014.jpg",
    source: "camera",
    run_day: 14,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 8,
    slot_key: "noon",
    canopy_temp_c: 24.5,
    canopy_rh_pct: 60,
    leaf_vpd_kpa: 1.05,
    camera_id: "camera.top",
    camera_label: "Top View",
    note: "Healthy kraut canopy",
    starred: false,
    exclude_from_timelapse: false,
    ...overrides,
  };
}

function makeCtrl(
  host: MockHost,
  payloadRef: { current: JournalPayload | null },
  overrides: Partial<JournalLightboxOptions> = {},
): {
  ctrl: JournalLightboxController;
  fetched: Array<{ path: string; opts?: { priority?: boolean; forceRefresh?: boolean } }>;
} {
  const fetched: Array<{ path: string; opts?: { priority?: boolean; forceRefresh?: boolean } }> =
    [];
  const ctrl = new JournalLightboxController(host, {
    getPayload: () => payloadRef.current,
    getLang: () => "en",
    getLabels: () => JOURNAL_CARD_I18N.en,
    enqueueMediaFetch: (path, opts) => {
      fetched.push({ path, opts });
    },
    ...overrides,
  });
  return { ctrl, fetched };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("JournalLightboxController opening, validation, and snapshot-list isolation", () => {
  it("rejects invalid indices and blank image URLs without corrupting active filtered lists", () => {
    const fx = createLightboxDomFixture();
    try {
      const snap1 = makeSnap({
        entry_id: "e-1",
        file_path: "snapshots/s1.jpg",
        image_url: "/api/s1.jpg",
      });
      const snap2 = makeSnap({
        entry_id: "e-2",
        file_path: "snapshots/s2.jpg",
        image_url: "   ",
      });
      const snapNull = makeSnap({
        entry_id: "e-3",
        file_path: "snapshots/s3.jpg",
        image_url: null,
      });
      const payloadRef: { current: JournalPayload | null } = {
        current: makeJournalPayload({ snapshots: [snap1, snap2, snapNull], timeline: [] }),
      };
      const { ctrl, fetched } = makeCtrl(fx.host, payloadRef);

      // Invalid indices and missing URLs while closed do nothing and leave activeSnapshots intact
      ctrl.openSnapshot(-1);
      ctrl.openSnapshot(Number.NaN);
      ctrl.openSnapshot(1.5);
      ctrl.openSnapshot(99);
      ctrl.openSnapshot(1);
      ctrl.openSnapshot(2);
      ctrl.openSnapshotFromList([snap2, snapNull], 0);
      ctrl.openSnapshotFromList([snap1], -1);
      expect(ctrl.media).toBeNull();
      expect(fetched).toEqual([]);

      // Open valid filtered list (caller mutating its array afterward must not mutate activeSnapshots)
      const filtered = [snap1];
      ctrl.openSnapshotFromList(filtered, 0);
      filtered.push(snap2);
      expect(ctrl.activeSnapshots).toEqual([snap1]);
      expect(ctrl.media?.path).toBe("/api/s1.jpg");

      // Invalid openSnapshot / openSnapshotFromList calls while open must NOT clobber _snapshotList
      ctrl.openSnapshot(99);
      ctrl.openSnapshot(1);
      ctrl.openSnapshotFromList([snapNull], 0);
      expect(ctrl.activeSnapshots).toEqual([snap1]);
      expect(ctrl.media?.path).toBe("/api/s1.jpg");

      // Null payload fallback in activeSnapshots, openSnapshot, and openSnapshotFromList with entry_id
      ctrl.close(false);
      payloadRef.current = null;
      expect(ctrl.activeSnapshots).toEqual([]);
      ctrl.openSnapshot(0);
      expect(ctrl.media).toBeNull();
      ctrl.openSnapshotFromList([snap1], 0);
      expect(ctrl.media?.entryId).toBe("e-1");
      expect(ctrl.noteDraft).toBe("Healthy kraut canopy");
      ctrl.close(false);
    } finally {
      fx.cleanup();
    }
  });

  it("handles openPhotoUrl fallback media selection, shared-photo ownership, external URLs, and clears stale lists", () => {
    const fx = createLightboxDomFixture();
    try {
      const snapCanonical = makeSnap({
        entry_id: "e-canonical",
        file_path: "snapshots/shared.jpg",
        image_url: "/api/shared_fresh.jpg",
        run_day: 20,
        phase_label: "Early Flower",
        note: "Canonical note",
      });
      const snapNoEntry = makeSnap({
        entry_id: "   ",
        file_path: "   ",
        image_url: "/api/unowned.jpg",
        run_day: Number.NaN,
        phase_label: "   ",
        camera_label: "   ",
        captured_at: "   ",
        note: null,
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      });
      const canonicalEntry = makeJournalTimelineItem({
        entry_id: "e-canonical",
        run_day: 20,
        phase_label: "Early Flower",
        content: "Canonical entry text",
        media: [
          makeJournalMediaItem({
            file_path: "snapshots/shared.jpg",
            image_url: "/api/shared_old.jpg",
          }),
        ],
      });
      const sharedEntry = makeJournalTimelineItem({
        entry_id: "e-shared",
        run_day: 19,
        phase_label: "Late Veg",
        content: "Shared entry note",
        media: [
          makeJournalMediaItem({
            file_path: "snapshots/missing.jpg",
            image_url: null,
          }),
          makeJournalMediaItem({
            file_path: "snapshots/shared.jpg",
            image_url: "/api/shared_fresh.jpg",
            camera_label: "Side Cam",
            captured_at: "",
          }),
        ],
      });

      const payloadRef: { current: JournalPayload | null } = {
        current: makeJournalPayload({
          snapshots: [snapCanonical, snapNoEntry],
          timeline: [canonicalEntry, sharedEntry],
        }),
      };
      const { ctrl, fetched } = makeCtrl(fx.host, payloadRef);

      // Empty media + blank specificUrl is a clean no-op
      const emptyEntry = makeJournalTimelineItem({
        entry_id: "e-empty",
        media: undefined as unknown as JournalTimelineItem["media"],
      });
      ctrl.openPhotoUrl(emptyEntry, "   ");
      expect(ctrl.media).toBeNull();

      // Open a filtered list first so we verify openPhotoUrl clears stale _snapshotList
      ctrl.openSnapshotFromList([snapNoEntry], 0);
      expect(ctrl.media?.entryId).toBeNull();
      expect(ctrl.media?.filePath).toBeNull();
      expect(ctrl.media?.title).toBe("");
      expect(ctrl.media?.subtitle).toBe("");
      expect(ctrl.noteDraft).toBe("");

      // Opening shared entry without specificUrl skips null media[0], clears stale _snapshotList,
      // keeps shared entryId, and keeps snapshotIndex pointing into payload.snapshots
      ctrl.openPhotoUrl(sharedEntry);
      expect(ctrl.activeSnapshots).toEqual([snapCanonical, snapNoEntry]);
      expect(ctrl.media?.entryId).toBe("e-shared");
      expect(ctrl.media?.snapshotIndex).toBe(0);
      expect(ctrl.media?.cameraLabel).toBe("Side Cam");
      expect(ctrl.noteDraft).toBe("Shared entry note");

      // Opening canonical entry matches by file_path even when media image_url differs, delegating to openSnapshot
      ctrl.openPhotoUrl(canonicalEntry, "  /api/shared_old.jpg  ");
      expect(ctrl.media?.entryId).toBe("e-canonical");
      expect(ctrl.media?.path).toBe("/api/shared_fresh.jpg");
      expect(ctrl.media?.snapshotIndex).toBe(0);
      expect(ctrl.noteDraft).toBe("Canonical entry text");

      // Opening external URL not in item.media (with empty entry_id and missing timestamp)
      const extItem = makeJournalTimelineItem({
        entry_id: "   ",
        timestamp_utc: "",
        content: "",
        media: [],
      });
      ctrl.openPhotoUrl(extItem, " /api/external.jpg ");
      expect(ctrl.media?.path).toBe("/api/external.jpg");
      expect(ctrl.media?.entryId).toBeNull();
      expect(ctrl.media?.filePath).toBeNull();
      expect(ctrl.media?.snapshotIndex).toBeNull();
      expect(ctrl.media?.capturedAt).toBeNull();
      expect(fetched.at(-1)).toEqual({ path: "/api/external.jpg", opts: { priority: true } });

      // When payload is null, openPhotoUrl still opens standalone photo cleanly
      payloadRef.current = null;
      ctrl.openPhotoUrl(sharedEntry, "/api/shared_fresh.jpg");
      expect(ctrl.media?.snapshotIndex).toBeNull();
      ctrl.close(false);
    } finally {
      fx.cleanup();
    }
  });

  it("handles openTimelapse and openCameraTimelapse with timelapse_enabled guards and sparse metadata", () => {
    const fx = createLightboxDomFixture();
    try {
      const snap = makeSnap();
      const payloadRef: { current: JournalPayload | null } = {
        current: makeJournalPayload({ timelapse_enabled: false, snapshots: [snap] }),
      };
      const { ctrl, fetched } = makeCtrl(fx.host, payloadRef, {
        getLabels: () => ({
          ...JOURNAL_CARD_I18N.en,
          photos_unit: "   ",
        }),
      });

      const genOnlyRun: JournalRunSummary = makeJournalRunSummary({
        run_id: "run-1",
        display_name: "Kraut Run",
        snapshot_count: 4,
        timelapse_url: "   ",
        timelapse_generate_url: " /api/gen.gif ",
      });
      const genOnlyCam: JournalCameraMeta = {
        entity_id: "camera.side",
        label: "Side View",
        snapshot_count: 3,
        has_timelapse: false,
        timelapse_url: null,
        timelapse_generate_url: "/api/cam_gen.gif",
      };

      // With timelapse_enabled === false, generate-only URLs are ignored
      ctrl.openTimelapse(genOnlyRun);
      ctrl.openCameraTimelapse(genOnlyRun, genOnlyCam);
      expect(ctrl.media).toBeNull();

      // Persisted timelapse_url still plays even when timelapse_enabled === false, and clears stale list
      ctrl.openSnapshotFromList([snap], 0);
      ctrl.openTimelapse({
        ...genOnlyRun,
        timelapse_url: " /api/persisted.gif ",
        snapshot_count: 5.8,
      });
      expect(ctrl.activeSnapshots).toEqual([snap]);
      expect(ctrl.media?.path).toBe("/api/persisted.gif");
      expect(ctrl.media?.isTimelapse).toBe(true);
      expect(ctrl.media?.subtitle).toBe("5 photos · paced by grow day");
      expect(fetched.at(-1)).toEqual({
        path: "/api/persisted.gif",
        opts: { priority: true, forceRefresh: true },
      });

      // With timelapse_enabled !== false, generate URLs open cleanly and sanitize bad counts
      payloadRef.current = makeJournalPayload({ timelapse_enabled: true, snapshots: [snap] });
      ctrl.openTimelapse({
        ...genOnlyRun,
        snapshot_count: -2,
      });
      expect(ctrl.media?.path).toBe("/api/gen.gif");
      expect(ctrl.media?.subtitle).toBe("");

      ctrl.openCameraTimelapse(
        { ...genOnlyRun, display_name: "", run_name: "", run_id: "" },
        { ...genOnlyCam, snapshot_count: Number.NaN },
      );
      expect(ctrl.media?.path).toBe("/api/cam_gen.gif");
      expect(ctrl.media?.title).toBe("Run timelapse · Side View");
      expect(ctrl.media?.subtitle).toBe("");

      // Persisted camera timelapse URL with valid count and photos_unit
      const { ctrl: ctrlEn } = makeCtrl(fx.host, payloadRef);
      ctrlEn.openCameraTimelapse(genOnlyRun, {
        ...genOnlyCam,
        timelapse_url: "/api/cam_persisted.gif",
        timelapse_generate_url: null,
      });
      expect(ctrlEn.media?.path).toBe("/api/cam_persisted.gif");
      expect(ctrlEn.media?.subtitle).toBe("Kraut Run · 3 photos · paced by grow day");

      ctrl.close(false);
      ctrlEn.close(false);
    } finally {
      fx.cleanup();
    }
  });
});

describe("JournalLightboxController stepping, keyboard hygiene, and focus preservation", () => {
  it("preserves Next/Prev focus, skips null-URL items, handles large negative deltas, and ignores invalid deltas", async () => {
    const fx = createLightboxDomFixture();
    try {
      const snap0 = makeSnap({
        entry_id: "e-0",
        file_path: "snapshots/s0.jpg",
        image_url: "/api/s0.jpg",
        note: "Zero",
      });
      const snapBlank = makeSnap({
        entry_id: "e-blank",
        file_path: "snapshots/blank.jpg",
        image_url: null,
      });
      const snap2 = makeSnap({
        entry_id: "e-2",
        file_path: "snapshots/s2.jpg",
        image_url: "/api/s2.jpg",
        note: "Two",
      });
      const payloadRef = {
        current: makeJournalPayload({ snapshots: [snap0, snapBlank, snap2], timeline: [] }),
      };
      const { ctrl } = makeCtrl(fx.host, payloadRef);

      // Stepping when closed is a no-op
      ctrl.step(1);
      expect(ctrl.media).toBeNull();

      // Open index 0 -> initial open focuses Close button
      ctrl.openSnapshot(0);
      await Promise.resolve();
      expect(fx.focused).toEqual(["close"]);
      fx.focused.length = 0;

      // Focus Next button, then step forward -> skips null snapBlank to index 2 WITHOUT stealing focus
      fx.nextBtn.focus();
      fx.focused.length = 0;
      ctrl.step(1);
      await Promise.resolve();
      expect(ctrl.media?.snapshotIndex).toBe(2);
      expect(ctrl.media?.path).toBe("/api/s2.jpg");
      expect(fx.focused).toEqual([]);
      expect(fx.shadow.activeElement).toBe(fx.nextBtn);

      // Invalid deltas (0, NaN, Infinity, sub-integer) do not wipe unsaved noteDraft or confirmDelete
      ctrl.setNoteDraft("Unsaved caption");
      ctrl.toggleConfirmDelete();
      await Promise.resolve();
      ctrl.step(0);
      ctrl.step(Number.NaN);
      ctrl.step(Number.POSITIVE_INFINITY);
      ctrl.step(0.4);
      expect(ctrl.media?.snapshotIndex).toBe(2);
      expect(ctrl.noteDraft).toBe("Unsaved caption");
      expect(ctrl.confirmDelete).toBe(true);

      // Large negative delta wraps safely via positive modulo and skips null snapBlank back to index 0
      fx.prevBtn.focus();
      fx.focused.length = 0;
      ctrl.step(-4);
      await Promise.resolve();
      expect(ctrl.media?.snapshotIndex).toBe(0);
      expect(ctrl.confirmDelete).toBe(false);
      expect(fx.focused).toEqual([]);
      expect(fx.shadow.activeElement).toBe(fx.prevBtn);

      // When every sibling lacks an image_url, step() is a no-op and Arrow keys are not swallowed
      ctrl.openSnapshotFromList([snap0, snapBlank], 0);
      ctrl.setNoteDraft("Keep me");
      const arrowEv = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
      window.dispatchEvent(arrowEv);
      expect(arrowEv.defaultPrevented).toBe(false);
      ctrl.step(1);
      expect(ctrl.media?.snapshotIndex).toBe(0);
      expect(ctrl.noteDraft).toBe("Keep me");

      // Single-snapshot list also does not swallow ArrowLeft/ArrowRight
      ctrl.openSnapshotFromList([snap0], 0);
      const singleArrowEv = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
      window.dispatchEvent(singleArrowEv);
      expect(singleArrowEv.defaultPrevented).toBe(false);

      ctrl.close(false);
    } finally {
      fx.cleanup();
    }
  });

  it("enforces Escape priority, IME/modifier/editable keyboard guards, and detached-trigger fallback focus", async () => {
    const fx = createLightboxDomFixture();
    try {
      const snap0 = makeSnap({
        entry_id: "e-0",
        file_path: "snapshots/s0.jpg",
        image_url: "/api/s0.jpg",
      });
      const snap1 = makeSnap({
        entry_id: "e-1",
        file_path: "snapshots/s1.jpg",
        image_url: "/api/s1.jpg",
      });
      const payloadRef = {
        current: makeJournalPayload({ snapshots: [snap0, snap1], timeline: [] }),
      };
      const { ctrl } = makeCtrl(fx.host, payloadRef);

      setActiveElement(fx.shadow, fx.triggerBtn);
      ctrl.openSnapshot(0);
      await Promise.resolve();

      // IME composition, Alt/Ctrl/Meta modifiers, Shift+Arrow, and caption input suppress Arrow stepping
      const blockedEvents = [
        new KeyboardEvent("keydown", { key: "ArrowRight", isComposing: true, cancelable: true }),
        new KeyboardEvent("keydown", { key: "Escape", isComposing: true, cancelable: true }),
        new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, cancelable: true }),
        new KeyboardEvent("keydown", { key: "ArrowLeft", ctrlKey: true, cancelable: true }),
        new KeyboardEvent("keydown", { key: "ArrowRight", metaKey: true, cancelable: true }),
        new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, cancelable: true }),
      ];
      for (const ev of blockedEvents) {
        window.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
      }
      expect(ctrl.media?.snapshotIndex).toBe(0);

      // Editable caption input blocks ArrowRight but allows Escape
      fx.captionInput.focus();
      const inputArrow = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
      window.dispatchEvent(inputArrow);
      expect(inputArrow.defaultPrevented).toBe(false);
      expect(ctrl.media?.snapshotIndex).toBe(0);

      // Plain ArrowRight from non-editable element steps cleanly
      fx.closeBtn.focus();
      const plainArrow = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
      window.dispatchEvent(plainArrow);
      expect(plainArrow.defaultPrevented).toBe(true);
      expect(ctrl.media?.snapshotIndex).toBe(1);

      // First Escape cancels confirmDelete and focuses Delete button; second Escape closes lightbox
      ctrl.toggleConfirmDelete();
      await Promise.resolve();
      expect(fx.focused.at(-1)).toBe("confirm-cancel");

      const firstEsc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
      window.dispatchEvent(firstEsc);
      await Promise.resolve();
      expect(firstEsc.defaultPrevented).toBe(true);
      expect(ctrl.confirmDelete).toBe(false);
      expect(ctrl.media).not.toBeNull();
      expect(fx.focused.at(-1)).toBe("delete");

      // Detach opening trigger before second Escape -> restores focus to returnFallbackSelector (#jr-run-select)
      fx.triggerBtn.remove();
      const secondEsc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
      window.dispatchEvent(secondEsc);
      await Promise.resolve();
      expect(secondEsc.defaultPrevented).toBe(true);
      expect(ctrl.media).toBeNull();
      expect(fx.focused.at(-1)).toBe("fallback");
    } finally {
      fx.cleanup();
    }
  });
});

describe("JournalLightboxController modal error, confirm, draft, and async race guards", () => {
  it("guards mutators when closed or non-editable, preserves confirm on error, and clears all sub-state on close", async () => {
    const fx = createLightboxDomFixture();
    try {
      const snapEditable = makeSnap({
        entry_id: "e-1",
        file_path: "snapshots/s1.jpg",
        image_url: "/api/s1.jpg",
        note: "Initial note",
      });
      const snapReadOnly = makeSnap({
        entry_id: "",
        file_path: "snapshots/readonly.jpg",
        image_url: "/api/readonly.jpg",
        note: null,
      });
      const payloadRef = {
        current: makeJournalPayload({ snapshots: [snapEditable, snapReadOnly], timeline: [] }),
      };
      const { ctrl } = makeCtrl(fx.host, payloadRef);

      // While closed: setActionError, dismissActionError, toggleConfirmDelete, cancelConfirmDelete,
      // setNoteDraft, and markNoteSaved are clean no-ops with zero requestUpdate churn
      const updatesBefore = fx.host.updates;
      ctrl.setActionError("Stale error while closed");
      ctrl.dismissActionError();
      ctrl.toggleConfirmDelete();
      ctrl.cancelConfirmDelete(true);
      ctrl.setNoteDraft("Closed draft");
      ctrl.markNoteSaved("e-1", "Closed save");
      expect(ctrl.actionError).toBe("");
      expect(ctrl.confirmDelete).toBe(false);
      expect(ctrl.noteDraft).toBe("");
      expect(fx.host.updates).toBe(updatesBefore);

      // On non-editable media (timelapse / missing entryId): toggleConfirmDelete & setNoteDraft are ignored
      ctrl.openSnapshot(1);
      await Promise.resolve();
      ctrl.toggleConfirmDelete();
      ctrl.setNoteDraft("Should not apply");
      expect(ctrl.confirmDelete).toBe(false);
      expect(ctrl.noteDraft).toBe("");
      // Escape closes immediately instead of being eaten by an invisible confirm bar
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      expect(ctrl.media).toBeNull();

      // Open editable snapshot -> test actionError trimming, dedup, confirm preservation, and focus recovery
      ctrl.openSnapshot(0);
      await Promise.resolve();
      ctrl.toggleConfirmDelete();
      await Promise.resolve();

      ctrl.setActionError("  Delete failed  ");
      expect(ctrl.actionError).toBe("Delete failed");
      expect(ctrl.confirmDelete).toBe(true);

      // Identical actionError is deduplicated
      const updatesAfterErr = fx.host.updates;
      ctrl.setActionError("Delete failed");
      expect(fx.host.updates).toBe(updatesAfterErr);

      // Clearing actionError while focus is NOT inside error banner leaves focus untouched
      fx.confirmCancelBtn.focus();
      fx.focused.length = 0;
      ctrl.setActionError("   ");
      await Promise.resolve();
      expect(ctrl.actionError).toBe("");
      expect(fx.focused).toEqual([]);

      // Clearing actionError while focus IS inside error banner recovers focus to Close
      ctrl.setActionError("Retry error");
      fx.errorDismissBtn.focus();
      fx.focused.length = 0;
      ctrl.setActionError("");
      await Promise.resolve();
      expect(ctrl.actionError).toBe("");
      expect(fx.focused).toEqual(["close"]);

      // dismissActionError restores focus to Close and is idempotent when already empty
      ctrl.setActionError("Banner error");
      fx.focused.length = 0;
      ctrl.dismissActionError();
      await Promise.resolve();
      expect(ctrl.actionError).toBe("");
      expect(fx.focused).toEqual(["close"]);
      ctrl.dismissActionError();

      // cancelConfirmDelete(false) clears confirm without moving focus
      fx.focused.length = 0;
      ctrl.cancelConfirmDelete(false);
      await Promise.resolve();
      expect(ctrl.confirmDelete).toBe(false);
      expect(fx.focused).toEqual([]);

      // toggleConfirmDelete toggling OFF restores focus to Delete button
      ctrl.toggleConfirmDelete();
      await Promise.resolve();
      fx.focused.length = 0;
      ctrl.toggleConfirmDelete();
      await Promise.resolve();
      expect(ctrl.confirmDelete).toBe(false);
      expect(fx.focused).toEqual(["delete"]);

      // close() clears noteDraft and _noteDirty (not only reset())
      ctrl.setNoteDraft("Unsaved private note");
      ctrl.close(false);
      expect(ctrl.noteDraft).toBe("");
      expect(ctrl.actionError).toBe("");
      expect(ctrl.confirmDelete).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  it("recovers focus cleanly when stepping or transitioning unmounts a focused sub-control", async () => {
    const fx = createLightboxDomFixture();
    try {
      const snapEditable = makeSnap({
        entry_id: "e-1",
        file_path: "snapshots/s1.jpg",
        image_url: "/api/s1.jpg",
      });
      const snapReadOnly = makeSnap({
        entry_id: "",
        file_path: "snapshots/s2.jpg",
        image_url: "/api/s2.jpg",
      });
      const payloadRef = {
        current: makeJournalPayload({ snapshots: [snapEditable, snapReadOnly], timeline: [] }),
      };
      const { ctrl } = makeCtrl(fx.host, payloadRef);

      // 1) Focused inside confirm bar when stepping -> recovers to Close
      ctrl.openSnapshot(0);
      await Promise.resolve();
      ctrl.toggleConfirmDelete();
      await Promise.resolve();
      fx.confirmCancelBtn.focus();
      fx.focused.length = 0;
      ctrl.step(1);
      await Promise.resolve();
      expect(fx.focused).toEqual(["close"]);

      // 2) Focused inside error banner when stepping -> recovers to Close
      ctrl.openSnapshot(0);
      await Promise.resolve();
      ctrl.setActionError("Error on snap 0");
      fx.errorDismissBtn.focus();
      fx.focused.length = 0;
      ctrl.step(1);
      await Promise.resolve();
      expect(fx.focused).toEqual(["close"]);

      // 3) Focused on edit control (star button) when stepping to non-editable snapshot -> recovers to Close
      ctrl.openSnapshot(0);
      await Promise.resolve();
      fx.starBtn.focus();
      fx.focused.length = 0;
      ctrl.step(1);
      await Promise.resolve();
      expect(fx.focused).toEqual(["close"]);

      // 4) Focused on Next button when opening timelapse (unmounts nav bar) -> recovers to Close
      ctrl.openSnapshot(0);
      await Promise.resolve();
      fx.nextBtn.focus();
      fx.focused.length = 0;
      ctrl.openTimelapse(
        makeJournalRunSummary({
          run_id: "run-1",
          timelapse_url: "/api/tl.gif",
        }),
      );
      await Promise.resolve();
      expect(fx.focused).toEqual(["close"]);

      // 5) Direct container focus (errorBanner itself) + null shadowRoot + null activeElement + throwing activeElement
      ctrl.openSnapshot(0);
      await Promise.resolve();
      ctrl.setActionError("Direct focus error");
      setActiveElement(fx.shadow, fx.errorBanner);
      fx.focused.length = 0;
      ctrl.setActionError("");
      await Promise.resolve();
      expect(fx.focused).toEqual(["close"]);

      ctrl.setActionError("Null active");
      setActiveElement(fx.shadow, null);
      fx.focused.length = 0;
      ctrl.setActionError("");
      await Promise.resolve();
      expect(fx.focused).toEqual([]);

      ctrl.setActionError("Throwing active");
      Object.defineProperty(fx.shadow, "activeElement", {
        configurable: true,
        get() {
          throw new Error("activeElement blocked");
        },
      });
      expect(() => ctrl.setActionError("")).not.toThrow();

      fx.host.shadowRoot = null;
      ctrl.setActionError("No shadow");
      expect(() => ctrl.setActionError("")).not.toThrow();

      ctrl.close(false);
    } finally {
      fx.cleanup();
    }
  });

  it("guards markNoteSaved against late saves after stepping or newer edits on the same entry", () => {
    const fx = createLightboxDomFixture();
    try {
      const snap1a = makeSnap({
        entry_id: "e-1",
        file_path: "snapshots/s1a.jpg",
        image_url: "/api/s1a.jpg",
        note: "Initial",
      });
      const snap1b = makeSnap({
        entry_id: "e-1",
        file_path: "snapshots/s1b.jpg",
        image_url: "/api/s1b.jpg",
        note: "Initial",
      });
      const snap2 = makeSnap({
        entry_id: "e-2",
        file_path: "snapshots/s2.jpg",
        image_url: "/api/s2.jpg",
        note: "Other entry",
      });
      const payloadRef = {
        current: makeJournalPayload({ snapshots: [snap1a, snap1b, snap2], timeline: [] }),
      };
      const { ctrl } = makeCtrl(fx.host, payloadRef);

      ctrl.openSnapshot(0);
      ctrl.setNoteDraft("  First save  ");
      // Repeated identical value while dirty does not churn updates
      const updatesBeforeDup = fx.host.updates;
      ctrl.setNoteDraft("  First save  ");
      expect(fx.host.updates).toBe(updatesBeforeDup);

      // Matching trimmed value commits cleanly and clears dirty flag
      ctrl.markNoteSaved("e-1", "First save");
      expect(ctrl.noteDraft).toBe("First save");

      // User starts typing a newer unsaved draft on e-1; stale save callback must NOT clobber it
      ctrl.setNoteDraft("Second newer edit");
      ctrl.markNoteSaved("e-1", "First save");
      expect(ctrl.noteDraft).toBe("Second newer edit");

      // Blank entryId or mismatched entryId is ignored
      ctrl.markNoteSaved("   ", "Nope");
      ctrl.markNoteSaved("e-2", "Wrong entry");
      expect(ctrl.noteDraft).toBe("Second newer edit");

      // Stepping to second photo of the SAME entry leaves draft clean; server save callback syncs cleanly
      ctrl.step(1);
      expect(ctrl.media?.entryId).toBe("e-1");
      expect(ctrl.noteDraft).toBe("Initial");
      ctrl.markNoteSaved("e-1", "Second newer edit");
      expect(ctrl.noteDraft).toBe("Second newer edit");

      // Stepping to a different entry ignores late callback for e-1
      ctrl.step(1);
      expect(ctrl.media?.entryId).toBe("e-2");
      ctrl.markNoteSaved("e-1", "Late e-1 save");
      expect(ctrl.noteDraft).toBe("Other entry");

      ctrl.close(false);
    } finally {
      fx.cleanup();
    }
  });
});

describe("JournalLightboxController reconciliation, prototype safety, and hostDisconnected", () => {
  it("reconciles filtered lists safely with prototype keys, blank paths, dedup, URL changes, and nav removal focus recovery", async () => {
    const fx = createLightboxDomFixture();
    try {
      const snapProto = makeSnap({
        entry_id: "e-proto",
        file_path: "__proto__",
        image_url: "/api/proto.jpg",
        note: "Proto kraut",
      });
      const snapCtor = makeSnap({
        entry_id: "e-ctor",
        file_path: "constructor",
        image_url: "/api/ctor.jpg",
        note: "Ctor kraut",
      });
      const snapNoPath = makeSnap({
        entry_id: "e-nopath",
        file_path: "",
        image_url: "/api/nopath.jpg",
        note: "By URL only",
      });
      const snapBlankBoth = makeSnap({
        entry_id: "e-blank",
        file_path: "",
        image_url: null,
      });

      const payloadRef = {
        current: makeJournalPayload({
          snapshots: [snapProto, snapCtor, snapNoPath, snapBlankBoth],
          timeline: [],
        }),
      };
      const { ctrl, fetched } = makeCtrl(fx.host, payloadRef);

      // Reconcile while closed is a no-op
      ctrl.reconcile([], []);
      expect(ctrl.media).toBeNull();

      // Open filtered list with prototype keys, duplicate ref, and url-only item
      ctrl.openSnapshotFromList([snapProto, snapProto, snapCtor, snapNoPath, snapBlankBoth], 0);
      await Promise.resolve();
      fx.nextBtn.focus();
      fx.focused.length = 0;

      // Push updates snapProto (same metadata, toggled exclude_from_timelapse) & deduplicates list
      // Include a null-URL snapshot and duplicate-URL snapshot to exercise map guard branches cleanly
      const snapProtoToggled = { ...snapProto, exclude_from_timelapse: true };
      const snapCtorUpdated = { ...snapCtor, starred: true };
      const snapNoPathUpdated = { ...snapNoPath };
      const snapDupUrl = makeSnap({
        entry_id: "e-dup",
        file_path: "snapshots/dup.jpg",
        image_url: "/api/proto.jpg",
      });
      const updatesBeforeToggle = fx.host.updates;
      ctrl.reconcile(
        [snapProtoToggled, snapCtorUpdated, snapNoPathUpdated, snapBlankBoth, snapDupUrl],
        [],
      );
      expect(ctrl.activeSnapshots).toEqual([snapProtoToggled, snapCtorUpdated, snapNoPathUpdated]);
      // Even though LightboxMedia fields did not change, requestUpdate fires so toolbar state refreshes
      expect(fx.host.updates).toBeGreaterThan(updatesBeforeToggle);
      // Focus stays on Next button (nav still has > 1 items)
      expect(fx.focused).toEqual([]);

      // Pushing identical object references with unchanged fields produces zero spurious updates
      const updatesBeforeNoop = fx.host.updates;
      ctrl.reconcile([snapProtoToggled, snapCtorUpdated, snapNoPathUpdated], []);
      expect(fx.host.updates).toBe(updatesBeforeNoop);

      // Dirty caption draft is preserved across live pushes on the same entry
      ctrl.setNoteDraft("Typing live draft");
      ctrl.reconcile([{ ...snapProtoToggled, note: "Server note" }, snapCtorUpdated], []);
      expect(ctrl.noteDraft).toBe("Typing live draft");

      // Push shrinks filtered list from 2 -> 1 while Next is focused, and changes snapProto's image_url:
      // re-fetches new image_url AND recovers focus from unmounted .jr-lightbox-nav to Close!
      const snapProtoNewUrl = {
        ...snapProtoToggled,
        image_url: "/api/proto_v2.jpg",
      };
      fx.nextBtn.focus();
      fx.focused.length = 0;
      ctrl.reconcile([snapProtoNewUrl], []);
      await Promise.resolve();
      expect(ctrl.media?.path).toBe("/api/proto_v2.jpg");
      expect(fetched.at(-1)).toEqual({ path: "/api/proto_v2.jpg", opts: { priority: true } });
      expect(fx.focused).toEqual(["close"]);

      // Push removes snapProtoNewUrl completely -> closes lightbox and restores fallback focus
      fx.triggerBtn.remove();
      fx.focused.length = 0;
      ctrl.reconcile([], []);
      await Promise.resolve();
      expect(ctrl.media).toBeNull();
      expect(fx.focused).toEqual(["fallback"]);

      // Matching by image_url fallback when snap file_path is empty
      ctrl.openSnapshotFromList([snapNoPath], 0);
      ctrl.reconcile([{ ...snapNoPath, run_day: 22 }], []);
      expect(ctrl.media?.title).toContain("Day 22");
      ctrl.close(false);
    } finally {
      fx.cleanup();
    }
  });

  it("reconciles shared-photo re-parenting, canonical fallback, standalone filePath/entryId photos, and timelapses", async () => {
    const fx = createLightboxDomFixture();
    try {
      const snapShared = makeSnap({
        entry_id: "e-canonical",
        file_path: "snapshots/shared.jpg",
        image_url: "/api/shared.jpg",
        run_day: 18,
        phase_label: "Early Flower",
        camera_label: null,
        note: "Snap fallback note",
      });
      const entryCanonicalNoMedia = makeJournalTimelineItem({
        entry_id: "e-canonical",
        run_day: 18,
        phase_label: "Early Flower",
        content: "Canonical sparse text",
        media: [],
      });
      const entryRealOwner = makeJournalTimelineItem({
        entry_id: "e-owner",
        run_day: 17,
        phase_label: "Late Veg",
        content: "Real owner text",
        media: [
          makeJournalMediaItem({
            file_path: "snapshots/shared.jpg",
            image_url: "/api/shared_owner.jpg",
            camera_label: "Owner Cam",
            captured_at: "2026-06-17T10:00:00+00:00",
          }),
        ],
      });
      const entryOther = makeJournalTimelineItem({
        entry_id: "e-other",
        run_day: 16,
        phase_label: "Early Veg",
        content: "Other entry",
        media: [
          makeJournalMediaItem({
            file_path: "snapshots/shared.jpg",
            image_url: "/api/shared.jpg",
          }),
        ],
      });

      const payloadRef = {
        current: makeJournalPayload({
          snapshots: [snapShared],
          timeline: [entryCanonicalNoMedia, entryRealOwner, entryOther],
        }),
      };
      const { ctrl } = makeCtrl(fx.host, payloadRef);

      // 1) Open from e-other, arm confirmDelete & actionError, focus confirm bar -> unlink from e-other:
      //    canonical does not own file, so _findReconciledEntry selects entryRealOwner, resets sub-state & recovers focus
      ctrl.openPhotoUrl(entryOther, "/api/shared.jpg");
      await Promise.resolve();
      ctrl.toggleConfirmDelete();
      await Promise.resolve();
      ctrl.setActionError("Old entry error");
      fx.confirmCancelBtn.focus();
      fx.focused.length = 0;

      ctrl.reconcile(
        [snapShared],
        [entryCanonicalNoMedia, entryRealOwner, { ...entryOther, media: [] }],
      );
      await Promise.resolve();
      expect(ctrl.media?.entryId).toBe("e-owner");
      expect(ctrl.media?.cameraLabel).toBe("Owner Cam");
      expect(ctrl.confirmDelete).toBe(false);
      expect(ctrl.actionError).toBe("");
      expect(ctrl.noteDraft).toBe("Real owner text");
      expect(fx.focused).toEqual(["close"]);

      // 2) If real owner is removed and only sparse canonical entry remains, fall back to canonical
      //    and recover focus if active inside error banner on entry change
      ctrl.setActionError("Owner error");
      fx.errorDismissBtn.focus();
      fx.focused.length = 0;
      ctrl.reconcile([snapShared], [entryCanonicalNoMedia]);
      await Promise.resolve();
      expect(ctrl.media?.entryId).toBe("e-canonical");
      expect(ctrl.noteDraft).toBe("Canonical sparse text");
      expect(fx.focused).toEqual(["close"]);

      // 3) Reconcile snap with same entryId picks cameraLabel fallback from entryMedia and clears dirty on entry -> null
      const entrySameIdWithCam = makeJournalTimelineItem({
        entry_id: "e-canonical",
        content: "Updated note only",
        media: [
          makeJournalMediaItem({
            file_path: "snapshots/shared.jpg",
            image_url: "/api/shared.jpg",
            camera_label: "Media Fallback Cam",
          }),
        ],
      });
      ctrl.reconcile([snapShared], [entrySameIdWithCam]);
      expect(ctrl.media?.cameraLabel).toBe("Media Fallback Cam");
      expect(ctrl.noteDraft).toBe("Updated note only");

      // Note-only change on same entry updates noteDraft and triggers requestUpdate
      const updatesBeforeNoteOnly = fx.host.updates;
      ctrl.reconcile([snapShared], [{ ...entrySameIdWithCam, content: "Second note only" }]);
      expect(ctrl.noteDraft).toBe("Second note only");
      expect(fx.host.updates).toBe(updatesBeforeNoteOnly + 1);

      // Snapshot loses entry_id while star button is focused -> recovers focus to Close
      fx.starBtn.focus();
      fx.focused.length = 0;
      ctrl.reconcile([{ ...snapShared, entry_id: "", captured_at: "", note: null }], []);
      await Promise.resolve();
      expect(ctrl.media?.entryId).toBeNull();
      expect(ctrl.media?.capturedAt).toBeNull();
      expect(ctrl.noteDraft).toBe("");
      expect(fx.focused).toEqual(["close"]);

      // Reconcile when lb.entryId === null and lb.capturedAt === null -> adopts new timeline owner
      // while exercising shared-photo fallbacks (entry.timestamp_utc, snap.image_url, snap.camera_label)
      const adoptedEntrySparseMedia = makeJournalTimelineItem({
        entry_id: "e-adopted",
        timestamp_utc: "2026-06-19T08:00:00+00:00",
        run_day: 19,
        phase_label: "Early Flower",
        content: "Adopted kraut photo",
        media: [
          makeJournalMediaItem({
            file_path: "snapshots/shared.jpg",
            image_url: null,
            captured_at: "",
            camera_label: null,
            source: undefined as unknown as "camera",
          }),
        ],
      });
      ctrl.reconcile(
        [{ ...snapShared, entry_id: "e-canonical", camera_label: "Snap Cam", captured_at: "" }],
        [adoptedEntrySparseMedia],
      );
      expect(ctrl.media?.entryId).toBe("e-adopted");
      expect(ctrl.media?.capturedAt).toBe("2026-06-19T08:00:00+00:00");
      expect(ctrl.media?.path).toBe("/api/shared.jpg");
      expect(ctrl.media?.cameraLabel).toBe("Snap Cam");
      expect(ctrl.media?.source).toBe("camera");

      // Shared-photo fallback to null capturedAt / lb.path / null cameraLabel when both entry & snap omit them
      ctrl.reconcile(
        [{ ...snapShared, entry_id: "e-canonical", image_url: null, camera_label: null }],
        [{ ...adoptedEntrySparseMedia, timestamp_utc: "" }],
      );
      expect(ctrl.media?.capturedAt).toBeNull();
      expect(ctrl.media?.path).toBe("/api/shared.jpg");
      expect(ctrl.media?.cameraLabel).toBeNull();
      // Re-reconcile unchanged item with capturedAt === null to evaluate full media diff check
      ctrl.reconcile(
        [{ ...snapShared, entry_id: "e-canonical", image_url: null, camera_label: null }],
        [{ ...adoptedEntrySparseMedia, timestamp_utc: "" }],
      );
      expect(ctrl.media?.capturedAt).toBeNull();
      ctrl.close(false);

      // 4) Standalone filePath photo (snapshotIndex === null) matched by snapshot later vs entry-only vs deleted
      const uploadEntry = makeJournalTimelineItem({
        entry_id: "e-up",
        run_day: 12,
        phase_label: "Early Veg",
        content: "Upload note",
        media: [
          makeJournalMediaItem({
            file_path: "uploads/leaf.jpg",
            image_url: "/api/uploads/leaf.jpg",
            source: "upload",
            captured_at: "",
            camera_label: null,
          }),
        ],
      });
      payloadRef.current = makeJournalPayload({ snapshots: [], timeline: [uploadEntry] });
      ctrl.openPhotoUrl(uploadEntry);
      expect(ctrl.media?.snapshotIndex).toBeNull();
      expect(ctrl.media?.filePath).toBe("uploads/leaf.jpg");

      // Matched in snapshots later -> reconciles with snap + entry
      const promotedSnap = makeSnap({
        entry_id: "e-up",
        file_path: "uploads/leaf.jpg",
        image_url: null,
        source: "upload",
        run_day: 13,
      });
      ctrl.reconcile([promotedSnap], [uploadEntry]);
      expect(ctrl.media?.title).toContain("Day 13");
      expect(ctrl.media?.path).toBe("/api/uploads/leaf.jpg");

      // Removed from snapshots and unlinked from entry -> closes cleanly
      ctrl.reconcile([], [{ ...uploadEntry, media: [] }]);
      expect(ctrl.media).toBeNull();

      // 5) Entry-backed photo with filePath === null (external specificUrl) matches media by image_url,
      //    handles blank timestamps, updates metadata, and closes when entry is deleted
      const extEntry = makeJournalTimelineItem({
        entry_id: "e-ext",
        timestamp_utc: "",
        run_day: 10,
        phase_label: "Seedling",
        content: "External photo",
        media: [
          makeJournalMediaItem({
            file_path: "",
            image_url: "/api/ext.jpg",
            captured_at: "",
            camera_label: null,
            source: "upload",
          }),
        ],
      });
      ctrl.openPhotoUrl(extEntry, "/api/ext.jpg");
      expect(ctrl.media?.entryId).toBe("e-ext");
      expect(ctrl.media?.filePath).toBeNull();

      ctrl.reconcile([], [{ ...extEntry, run_day: 11, content: "External updated" }]);
      expect(ctrl.media?.title).toContain("Day 11");
      expect(ctrl.media?.capturedAt).toBeNull();
      expect(ctrl.noteDraft).toBe("External updated");

      // Reconcile entry-only photo when media array is cleared (falls back to lb.path and lb.source)
      ctrl.reconcile([], [{ ...extEntry, run_day: 11, media: [] }]);
      expect(ctrl.media?.path).toBe("/api/ext.jpg");
      expect(ctrl.media?.source).toBe("upload");

      ctrl.reconcile([], []);
      expect(ctrl.media).toBeNull();

      // 6) Timelapse (entryId === null, filePath === null, snapshotIndex === null) stays open on pushes
      ctrl.openTimelapse(makeJournalRunSummary({ timelapse_url: "/api/tl.gif" }));
      ctrl.reconcile([], []);
      expect(ctrl.media?.path).toBe("/api/tl.gif");
      ctrl.close(false);
    } finally {
      fx.cleanup();
    }
  });

  it("cleans up global keydown listeners and queued focus on hostDisconnected and supports clean reconnect and reset", async () => {
    const fx = createLightboxDomFixture();
    try {
      const addSpy = vi.spyOn(window, "addEventListener");
      const removeSpy = vi.spyOn(window, "removeEventListener");
      const snap = makeSnap();
      const payloadRef = { current: makeJournalPayload({ snapshots: [snap], timeline: [] }) };
      const { ctrl } = makeCtrl(fx.host, payloadRef);

      fx.host.setDeferred(true);
      ctrl.hostConnected();
      ctrl.openSnapshot(0);
      expect(
        addSpy.mock.calls.filter(([type, , capture]) => type === "keydown" && capture === true),
      ).toHaveLength(1);

      // Disconnect detaches listener and cancels queued post-render focus
      ctrl.hostDisconnected();
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(fx.focused).toEqual([]);
      expect(
        removeSpy.mock.calls.filter(([type, , capture]) => type === "keydown" && capture === true),
      ).toHaveLength(1);

      // Escape while disconnected does not close
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      expect(ctrl.media).not.toBeNull();

      // Reconnect re-attaches listener; reset() clears all state silently without restoring focus
      ctrl.hostConnected();
      ctrl.setActionError("Transient");
      ctrl.setNoteDraft("Transient draft");
      ctrl.toggleConfirmDelete();
      ctrl.reset();
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(ctrl.media).toBeNull();
      expect(ctrl.actionError).toBe("");
      expect(ctrl.noteDraft).toBe("");
      expect(ctrl.confirmDelete).toBe(false);
      expect(fx.focused).toEqual([]);
    } finally {
      fx.cleanup();
    }
  });
});
