import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import type { JournalComposerController } from "../src/cards/journal/composer_controller.ts";
import type { JournalExportController } from "../src/cards/journal/export_controller.ts";
import {
  createDefaultComposerDraft,
  type JournalEntryDraft,
  type LightboxMedia,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  PHOTO_PICKER_PAGE_SIZE,
  type PhotoAttachMode,
  type RunMetadataDraft,
} from "../src/cards/journal/formatters.ts";
import type { JournalLightboxController } from "../src/cards/journal/lightbox_controller.ts";
import {
  type ComposerProps,
  type ExportPanelProps,
  type LightboxProps,
  renderComposer,
  renderEditRunPanel,
  renderExportPanel,
  renderLightbox,
} from "../src/cards/journal/render_panels.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../src/generated/i18n/journal_card.ts";
import type {
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../src/types.ts";
import {
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalSnapshotItem,
  makeJournalTimelineItem,
} from "./fixtures/payloads.ts";

const EN: JournalCardLabels = JOURNAL_CARD_I18N.en;
const DE: JournalCardLabels = JOURNAL_CARD_I18N.de;

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__proto__",
];

function mountTemplate(tpl: TemplateResult | symbol): {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  rerender: (next: TemplateResult | symbol) => void;
  cleanup: () => void;
} {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  render(tpl, shadow);
  return {
    host,
    shadow,
    rerender: (next) => render(next, shadow),
    cleanup: () => host.remove(),
  };
}

function queryRequired<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) {
    throw new Error(`Expected element matching selector: ${selector}`);
  }
  return el;
}

function assertPanelMarkupHygiene(root: ShadowRoot): void {
  for (const btn of root.querySelectorAll("button")) {
    const type = btn.getAttribute("type");
    expect(type === "button" || type === "submit").toBe(true);
    expect(btn.querySelector("button")).toBeNull();
    expect(btn.querySelector("kc-tooltip")).toBeNull();
    if (btn.hasAttribute("title")) {
      expect((btn.getAttribute("title") ?? "").trim().length).toBeGreaterThan(0);
    }
  }
  for (const icon of root.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
}

function makeRunDraft(overrides: Partial<RunMetadataDraft> = {}): RunMetadataDraft {
  return {
    runName: "Spring Run",
    cultivar: "Northern Lights",
    breeder: "Sensi",
    geneticsType: "photoperiod",
    plantCount: "2",
    substrateNote: "11 L Soil",
    dryYieldGrams: "120.5",
    expectedHarvestDay: "65",
    harvestSlotPreference: "any_time",
    ...overrides,
  };
}

function makeDraft(overrides: Partial<JournalEntryDraft> = {}): JournalEntryDraft {
  return {
    ...createDefaultComposerDraft(),
    ...overrides,
  };
}

function makeRun(overrides: Partial<JournalRunSummary> = {}): JournalRunSummary {
  const base = makeJournalPayload().selected_run;
  if (!base) {
    throw new Error("Expected fixture selected_run");
  }
  return {
    ...base,
    ...overrides,
  };
}

function makeSnap(overrides: Partial<JournalSnapshotItem> = {}): JournalSnapshotItem {
  return makeJournalSnapshotItem({
    entry_id: "entry-1",
    file_path: "snapshots/main_tent/run_002/day014.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
    source: "camera",
    run_day: 14,
    camera_label: "Top View",
    ...overrides,
  });
}

interface MockComposerState {
  editRunOpen: boolean;
  runDraft: RunMetadataDraft | null;
  savingRun: boolean;
  composerOpen: boolean;
  backdateOpen: boolean;
  photoMode: PhotoAttachMode;
  composerDraft: JournalEntryDraft;
  submitting: boolean;
  updatingEntry: boolean;
  saveRunMetadata: ReturnType<typeof vi.fn>;
  cancelEditRun: ReturnType<typeof vi.fn>;
  updateRunDraft: ReturnType<typeof vi.fn>;
  submitEntry: ReturnType<typeof vi.fn>;
  closePanels: ReturnType<typeof vi.fn>;
  updateComposerDraft: ReturnType<typeof vi.fn>;
  toggleDraftTag: ReturnType<typeof vi.fn>;
  commitDraftCustomTag: ReturnType<typeof vi.fn>;
  setComposerTimestamp: ReturnType<typeof vi.fn>;
  toggleBackdate: ReturnType<typeof vi.fn>;
  toggleDraftPhoto: ReturnType<typeof vi.fn>;
  toggleComposerTrichomes: ReturnType<typeof vi.fn>;
  toggleComposerPhotoPicker: ReturnType<typeof vi.fn>;
  setPhotoMode: ReturnType<typeof vi.fn>;
  patchEntry: ReturnType<typeof vi.fn>;
  removeMediaFromEntry: ReturnType<typeof vi.fn>;
}

function makeMockComposer(overrides: Partial<MockComposerState> = {}): {
  ctrl: JournalComposerController;
  mock: MockComposerState;
} {
  const mock: MockComposerState = {
    editRunOpen: false,
    runDraft: null,
    savingRun: false,
    composerOpen: false,
    backdateOpen: false,
    photoMode: "none",
    composerDraft: makeDraft(),
    submitting: false,
    updatingEntry: false,
    saveRunMetadata: vi.fn((ev: Event) => {
      ev.preventDefault();
    }),
    cancelEditRun: vi.fn(),
    updateRunDraft: vi.fn(),
    submitEntry: vi.fn((ev: Event) => {
      ev.preventDefault();
    }),
    closePanels: vi.fn(),
    updateComposerDraft: vi.fn(),
    toggleDraftTag: vi.fn(),
    commitDraftCustomTag: vi.fn(),
    setComposerTimestamp: vi.fn(),
    toggleBackdate: vi.fn(),
    toggleDraftPhoto: vi.fn(),
    toggleComposerTrichomes: vi.fn(),
    toggleComposerPhotoPicker: vi.fn(),
    setPhotoMode: vi.fn(),
    patchEntry: vi.fn(),
    removeMediaFromEntry: vi.fn(),
    ...overrides,
  };
  return { ctrl: mock as unknown as JournalComposerController, mock };
}

interface MockExportState {
  open: boolean;
  scope: "run" | "all";
  includeHourly: boolean;
  downloading: boolean;
  downloadingFormat: "markdown" | "json" | "zip" | null;
  close: ReturnType<typeof vi.fn>;
  setIncludeHourly: ReturnType<typeof vi.fn>;
  setScope: ReturnType<typeof vi.fn>;
  download: ReturnType<typeof vi.fn>;
}

function makeMockExport(overrides: Partial<MockExportState> = {}): {
  ctrl: JournalExportController;
  mock: MockExportState;
} {
  const mock: MockExportState = {
    open: true,
    scope: "run",
    includeHourly: true,
    downloading: false,
    downloadingFormat: null,
    close: vi.fn(),
    setIncludeHourly: vi.fn(),
    setScope: vi.fn(),
    download: vi.fn(),
    ...overrides,
  };
  return { ctrl: mock as unknown as JournalExportController, mock };
}

interface MockLightboxState {
  media: LightboxMedia | null;
  activeSnapshots: readonly JournalSnapshotItem[];
  confirmDelete: boolean;
  actionError: string;
  noteDraft: string;
  close: ReturnType<typeof vi.fn>;
  toggleConfirmDelete: ReturnType<typeof vi.fn>;
  cancelConfirmDelete: ReturnType<typeof vi.fn>;
  dismissActionError: ReturnType<typeof vi.fn>;
  setNoteDraft: ReturnType<typeof vi.fn>;
  markNoteSaved: ReturnType<typeof vi.fn>;
  step: ReturnType<typeof vi.fn>;
}

function makeMockLightbox(overrides: Partial<MockLightboxState> = {}): {
  ctrl: JournalLightboxController;
  mock: MockLightboxState;
} {
  const mock: MockLightboxState = {
    media: {
      path: "/api/kraut_control/snapshots/entry-1/day014.jpg",
      entryId: "entry-1",
      filePath: "snapshots/main_tent/run_002/day014.jpg",
      source: "camera",
      title: "Day 14 · Early Veg",
      subtitle: "Jun 14, 12:00 · 24.5 °C",
      snapshotIndex: 0,
      cameraLabel: "Top View",
      capturedAt: "2026-06-14T12:00:00+00:00",
    },
    activeSnapshots: [makeSnap()],
    confirmDelete: false,
    actionError: "",
    noteDraft: "Canopy fill",
    close: vi.fn(),
    toggleConfirmDelete: vi.fn(),
    cancelConfirmDelete: vi.fn(),
    dismissActionError: vi.fn(),
    setNoteDraft: vi.fn(),
    markNoteSaved: vi.fn(),
    step: vi.fn(),
    ...overrides,
  };
  return { ctrl: mock as unknown as JournalLightboxController, mock };
}

describe("renderEditRunPanel", () => {
  it("returns nothing when closed or missing runDraft", () => {
    const run = makeRun();
    const closed = makeMockComposer({ editRunOpen: false, runDraft: makeRunDraft() });
    const mounted = mountTemplate(renderEditRunPanel(closed.ctrl, run, EN));
    try {
      expect(mounted.shadow.querySelector("form")).toBeNull();

      const missingDraft = makeMockComposer({ editRunOpen: true, runDraft: null });
      mounted.rerender(renderEditRunPanel(missingDraft.ctrl, run, EN));
      expect(mounted.shadow.querySelector("form")).toBeNull();
    } finally {
      mounted.cleanup();
    }
  });

  it("wires all inputs, live() bindings, a11y attributes, close/cancel actions, and save states", () => {
    const run = makeRun({
      run_id: "run-002",
      display_name: "Summer Canopy",
      status: "active",
    });
    const { ctrl, mock } = makeMockComposer({
      editRunOpen: true,
      runDraft: makeRunDraft({
        geneticsType: "  AUTOFLOWER ",
        harvestSlotPreference: " END_OF_DARK_PERIOD ",
      }),
    });
    const mounted = mountTemplate(renderEditRunPanel(ctrl, run, EN));
    try {
      const { shadow } = mounted;
      const form = queryRequired<HTMLFormElement>(shadow, "#jr-edit-run-panel");
      expect(form.getAttribute("aria-labelledby")).toBe("jr-edit-run-title");
      expect(form.hasAttribute("aria-busy")).toBe(false);

      const sub = queryRequired<HTMLElement>(shadow, ".jr-panel-sub");
      expect(sub.textContent).toBe("Summer Canopy");
      expect(sub.getAttribute("title")).toBe("run-002");

      // Numeric inputs declare appropriate virtual keyboard inputmodes
      expect(queryRequired<HTMLInputElement>(shadow, "#jr-meta-plants").inputMode).toBe("numeric");
      expect(queryRequired<HTMLInputElement>(shadow, "#jr-meta-yield").inputMode).toBe("decimal");
      expect(queryRequired<HTMLInputElement>(shadow, "#jr-meta-harvest-day").inputMode).toBe(
        "numeric",
      );

      // Normalized selects reconcile case/whitespace values
      const genSelect = queryRequired<HTMLSelectElement>(shadow, "#jr-meta-genetics");
      const slotSelect = queryRequired<HTMLSelectElement>(shadow, "#jr-meta-harvest-slot");
      expect(genSelect.value).toBe("autoflower");
      expect(slotSelect.value).toBe("end_of_dark_period");

      // Exercise every input & select handler
      const inputCases: ReadonlyArray<[string, string, Partial<RunMetadataDraft>]> = [
        ["#jr-meta-name", "Autumn Run", { runName: "Autumn Run" }],
        ["#jr-meta-cultivar", "Blueberry", { cultivar: "Blueberry" }],
        ["#jr-meta-breeder", "Humboldt", { breeder: "Humboldt" }],
        ["#jr-meta-plants", "4", { plantCount: "4" }],
        ["#jr-meta-substrate", "15 L Coco", { substrateNote: "15 L Coco" }],
        ["#jr-meta-yield", "210.5", { dryYieldGrams: "210.5" }],
        ["#jr-meta-harvest-day", "70", { expectedHarvestDay: "70" }],
      ];
      for (const [selector, val, expectedPatch] of inputCases) {
        const input = queryRequired<HTMLInputElement>(shadow, selector);
        input.value = val;
        input.dispatchEvent(new Event("input"));
        expect(mock.updateRunDraft).toHaveBeenCalledWith(expectedPatch);
      }

      genSelect.value = "photoperiod";
      genSelect.dispatchEvent(new Event("change"));
      expect(mock.updateRunDraft).toHaveBeenCalledWith({ geneticsType: "photoperiod" });

      slotSelect.value = "any_time";
      slotSelect.dispatchEvent(new Event("change"));
      expect(mock.updateRunDraft).toHaveBeenCalledWith({ harvestSlotPreference: "any_time" });

      // live() restores DOM values back to controller draft even when draft reference is unchanged
      mounted.rerender(renderEditRunPanel(ctrl, run, EN));
      expect(queryRequired<HTMLInputElement>(shadow, "#jr-meta-name").value).toBe("Spring Run");
      expect(genSelect.value).toBe("autoflower");
      expect(slotSelect.value).toBe("end_of_dark_period");

      // Close icon button and footer Cancel button both invoke cancelEditRun(true)
      queryRequired<HTMLButtonElement>(shadow, ".jr-panel-close").click();
      const cancelBtn = queryRequired<HTMLButtonElement>(
        shadow,
        '.jr-form-btns button[type="button"]',
      );
      cancelBtn.click();
      expect(mock.cancelEditRun).toHaveBeenCalledTimes(2);
      expect(mock.cancelEditRun).toHaveBeenNthCalledWith(1, true);
      expect(mock.cancelEditRun).toHaveBeenNthCalledWith(2, true);

      // Form submission delegates to composer.saveRunMetadata
      form.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(mock.saveRunMetadata).toHaveBeenCalledTimes(1);

      // Saving state marks form aria-busy, disables submit, and renders spinner
      const savingMock = makeMockComposer({
        editRunOpen: true,
        savingRun: true,
        runDraft: makeRunDraft({
          runName: null as unknown as string,
          geneticsType: "unknown",
          harvestSlotPreference: "unknown",
        }),
      });
      mounted.rerender(
        renderEditRunPanel(
          savingMock.ctrl,
          makeRun({ display_name: undefined, run_name: null, run_id: "   " }),
          { ...EN, close: "   " },
        ),
      );
      expect(form.getAttribute("aria-busy")).toBe("true");
      expect(shadow.querySelector(".jr-panel-sub")).toBeNull();
      expect(
        queryRequired<HTMLButtonElement>(shadow, ".jr-panel-close").hasAttribute("title"),
      ).toBe(false);
      expect(queryRequired<HTMLInputElement>(shadow, "#jr-meta-name").value).toBe("");
      expect(genSelect.value).toBe("photoperiod");
      expect(slotSelect.value).toBe("any_time");
      const saveBtn = queryRequired<HTMLButtonElement>(shadow, '[data-save-run-meta="true"]');
      expect(saveBtn.disabled).toBe(true);
      expect(saveBtn.textContent).toContain(EN.saving);
      expect(saveBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:loading");

      // Archived runs require a valid non-"current" run_id to enable Save
      const archComposer = makeMockComposer({ editRunOpen: true, runDraft: makeRunDraft() });
      for (const badRunId of ["", "   ", "current", "CURRENT"]) {
        mounted.rerender(
          renderEditRunPanel(
            archComposer.ctrl,
            makeRun({ status: "completed", run_id: badRunId }),
            EN,
          ),
        );
        expect(
          queryRequired<HTMLButtonElement>(shadow, '[data-save-run-meta="true"]').disabled,
        ).toBe(true);
      }
      mounted.rerender(
        renderEditRunPanel(
          archComposer.ctrl,
          makeRun({ status: "completed", run_id: "run-001" }),
          EN,
        ),
      );
      expect(queryRequired<HTMLButtonElement>(shadow, '[data-save-run-meta="true"]').disabled).toBe(
        false,
      );

      assertPanelMarkupHygiene(shadow);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderComposer", () => {
  function makeComposerProps(overrides: Partial<ComposerProps> = {}): ComposerProps {
    const payload = overrides.payload ?? makeJournalPayload();
    const run = overrides.run ?? payload.selected_run ?? makeRun();
    const { ctrl } = makeMockComposer({ composerOpen: true });
    return {
      composer: ctrl,
      payload,
      run,
      entityId: "sensor.main_tent_controller_status",
      mediaUrls: {},
      labels: EN,
      ...overrides,
    };
  }

  it("returns nothing when composerOpen is false", () => {
    const { ctrl } = makeMockComposer({ composerOpen: false });
    const mounted = mountTemplate(renderComposer(makeComposerProps({ composer: ctrl })));
    try {
      expect(mounted.shadow.querySelector("form")).toBeNull();
    } finally {
      mounted.cleanup();
    }
  });

  it("enforces fail-closed dark-period photoperiod safety on canCapture and live-capture-only hasContent", () => {
    // Drifted payload claims can_capture_snapshot_now=true while flowering dark-period guard is active
    const driftedDarkPayload = makeJournalPayload({
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: true,
      has_camera: true,
    });
    const { ctrl, mock } = makeMockComposer({
      composerOpen: true,
      photoMode: "capture",
      composerDraft: makeDraft({ title: "", content: "", tags: ["note"], snapshotPaths: [] }),
    });
    const mounted = mountTemplate(
      renderComposer(
        makeComposerProps({
          composer: ctrl,
          payload: driftedDarkPayload,
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      // Live photo capture button MUST NOT mount during flowering dark period
      expect(shadow.querySelector('[data-photo-mode="capture"]')).toBeNull();
      const guard = queryRequired<HTMLElement>(shadow, '[data-dark-guard="true"]');
      expect(guard.textContent).toContain(EN.dark_guard_flowering);
      // Live-capture-only submission MUST stay disabled when dark guard blocks capture
      const submitBtn = queryRequired<HTMLButtonElement>(shadow, 'button[type="submit"]');
      expect(submitBtn.disabled).toBe(true);

      // Non-flowering lights-off displays night guard notice and blocks live-capture-only submit
      mounted.rerender(
        renderComposer(
          makeComposerProps({
            composer: ctrl,
            payload: makeJournalPayload({
              is_lights_on: false,
              dark_period_light_leak_guard: false,
              can_capture_snapshot_now: false,
              has_camera: true,
            }),
          }),
        ),
      );
      expect(shadow.querySelector('[data-photo-mode="capture"]')).toBeNull();
      expect(queryRequired<HTMLElement>(shadow, '[data-dark-guard="true"]').textContent).toContain(
        EN.dark_guard_night,
      );
      expect(submitBtn.disabled).toBe(true);

      // Without camera, neither live capture button nor dark guard notice renders
      mounted.rerender(
        renderComposer(
          makeComposerProps({
            composer: ctrl,
            payload: makeJournalPayload({
              is_lights_on: false,
              dark_period_light_leak_guard: false,
              can_capture_snapshot_now: false,
              has_camera: false,
            }),
          }),
        ),
      );
      expect(shadow.querySelector('[data-photo-mode="capture"]')).toBeNull();
      expect(shadow.querySelector('[data-dark-guard="true"]')).toBeNull();

      // Active run with lights ON and can_capture_snapshot_now=true enables live-capture-only submit
      const activeLightsOnPayload = makeJournalPayload({
        is_lights_on: true,
        dark_period_light_leak_guard: true,
        can_capture_snapshot_now: true,
        has_camera: true,
      });
      mounted.rerender(
        renderComposer(makeComposerProps({ composer: ctrl, payload: activeLightsOnPayload })),
      );
      const captureBtn = queryRequired<HTMLButtonElement>(shadow, '[data-photo-mode="capture"]');
      expect(captureBtn.getAttribute("aria-pressed")).toBe("true");
      expect(captureBtn.classList.contains("is-active")).toBe(true);
      expect(submitBtn.disabled).toBe(false);
      captureBtn.click();
      expect(mock.setPhotoMode).toHaveBeenCalledWith("none");

      // Backdated active run disables live capture button and blocks live-capture-only submit
      const backdated = makeMockComposer({
        composerOpen: true,
        photoMode: "capture",
        composerDraft: makeDraft({ timestampLocal: "2026-06-10T09:00" }),
      });
      mounted.rerender(
        renderComposer(
          makeComposerProps({
            composer: backdated.ctrl,
            payload: activeLightsOnPayload,
          }),
        ),
      );
      expect(shadow.querySelector('[data-photo-mode="capture"]')).toBeNull();
      expect(shadow.querySelector('[data-dark-guard="true"]')).toBeNull();
      expect(submitBtn.disabled).toBe(true);

      // Drifted photoMode="capture" alongside non-empty snapshotPaths does NOT treat live capture as active
      // and invalid traversal paths do NOT enable empty submits
      const driftedPaths = makeMockComposer({
        composerOpen: true,
        photoMode: "capture",
        composerDraft: makeDraft({
          snapshotPaths: ["   ", "../secret.jpg", "bad\\path.jpg", "null\0.jpg"],
        }),
      });
      mounted.rerender(
        renderComposer(
          makeComposerProps({
            composer: driftedPaths.ctrl,
            payload: activeLightsOnPayload,
          }),
        ),
      );
      const captureBtnDrifted = queryRequired<HTMLButtonElement>(
        shadow,
        '[data-photo-mode="capture"]',
      );
      expect(captureBtnDrifted.getAttribute("aria-pressed")).toBe("false");
      expect(submitBtn.disabled).toBe(true);
      captureBtnDrifted.click();
      expect(driftedPaths.mock.setPhotoMode).toHaveBeenCalledWith("capture");

      assertPanelMarkupHygiene(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("forwards isMediaFailed to renderPickedPhotos and blocks unsafe/prototype mediaUrls in composer previews", () => {
    const validPath = "/api/kraut_control/snapshots/entry-1/day014.jpg";
    const failPath = "/api/kraut_control/snapshots/entry-1/failed.jpg";
    const unsafeSrcPath = "/api/kraut_control/snapshots/entry-1/unsafe_src.jpg";
    const traversalPath = "/api/kraut_control/snapshots/entry-1/../secret.jpg";
    const paddedPath = ` ${validPath} `;
    const protoSnap = makeSnap({
      file_path: "snaps/proto.jpg",
      image_url: "toString",
      camera_label: "Proto Cam",
    });
    const snapshots: JournalSnapshotItem[] = [
      makeSnap({
        file_path: "snaps/valid.jpg",
        image_url: validPath,
        camera_label: "Valid Cam",
      }),
      makeSnap({
        file_path: "snaps/failed.jpg",
        image_url: failPath,
        camera_label: "Failed Cam",
      }),
      makeSnap({
        file_path: "snaps/unsafe_src.jpg",
        image_url: unsafeSrcPath,
        camera_label: "Unsafe Src Cam",
      }),
      makeSnap({
        file_path: "snaps/traversal.jpg",
        image_url: traversalPath,
        camera_label: "Traversal Cam",
      }),
      makeSnap({
        file_path: "snaps/padded.jpg",
        image_url: paddedPath,
        camera_label: "Padded Cam",
      }),
      makeSnap({
        file_path: "snaps/no_url.jpg",
        image_url: null,
        camera_label: "No URL Cam",
      }),
      protoSnap,
    ];
    const payload = makeJournalPayload({ snapshots });
    const { ctrl } = makeMockComposer({
      composerOpen: true,
      composerDraft: makeDraft({
        photoPickerOpen: true,
        snapshotPaths: [
          "snaps/valid.jpg",
          "snaps/failed.jpg",
          "snaps/unsafe_src.jpg",
          "snaps/traversal.jpg",
          "snaps/padded.jpg",
          "snaps/proto.jpg",
        ],
      }),
    });

    const mounted = mountTemplate(
      renderComposer(
        makeComposerProps({
          composer: ctrl,
          payload,
          mediaUrls: {
            [validPath]: "blob:composer-ok",
            // Even when mediaUrls has a stale entry for failPath, isMediaFailed must win
            [failPath]: "blob:stale-failed",
            [unsafeSrcPath]: "javascript:alert(1)",
            [traversalPath]: "blob:never-render",
            [paddedPath]: "blob:never-render-padded",
          },
          isMediaFailed: (path) => path === failPath,
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      // Valid picked chip renders <img>
      const validChip = queryRequired<HTMLElement>(shadow, '[data-picked-path="snaps/valid.jpg"]');
      const validImg = queryRequired<HTMLImageElement>(validChip, "img.jr-picked-thumb");
      expect(validImg.getAttribute("src")).toBe("blob:composer-ok");

      // Failed picked chip receives forwarded isMediaFailed and renders broken-image icon (no <img>)
      const failedChip = queryRequired<HTMLElement>(
        shadow,
        '[data-picked-path="snaps/failed.jpg"]',
      );
      expect(failedChip.querySelector("img")).toBeNull();
      expect(failedChip.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      // Unsafe src, traversal path, padded path, and prototype key all fail closed without <img>
      for (const fp of [
        "snaps/unsafe_src.jpg",
        "snaps/traversal.jpg",
        "snaps/padded.jpg",
        "snaps/proto.jpg",
      ]) {
        const chip = queryRequired<HTMLElement>(shadow, `[data-picked-path="${fp}"]`);
        expect(chip.querySelector("img"), `Unexpected <img> for ${fp}`).toBeNull();
        expect(chip.querySelector("ha-icon")?.getAttribute("icon")).toBe(
          "mdi:image-broken-variant",
        );
      }

      // Photo picker tiles mirror the exact same safe/failed/blocked behavior
      const validTile = queryRequired<HTMLElement>(
        shadow,
        '[data-pick-snapshot="snaps/valid.jpg"]',
      );
      expect(validTile.querySelector("img")?.getAttribute("src")).toBe("blob:composer-ok");
      const failedTile = queryRequired<HTMLElement>(
        shadow,
        '[data-pick-snapshot="snaps/failed.jpg"]',
      );
      expect(failedTile.querySelector("img")).toBeNull();
      expect(failedTile.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      // Pick photos toggle badge reflects deduplicated valid snapshot count
      const pickerToggle = queryRequired<HTMLButtonElement>(
        shadow,
        '[data-toggle-photo-picker="true"]',
      );
      expect(pickerToggle.textContent).toContain(`(6/${MAX_JOURNAL_SNAPSHOT_PATHS})`);
      assertPanelMarkupHygiene(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("wires all composer callbacks, normalizes non-finite picker pagination, and checks busy/entity/archived submit gates", () => {
    const snaps = Array.from({ length: 30 }, (_, idx) =>
      makeSnap({
        file_path: `snaps/p${idx}.jpg`,
        image_url: `/api/kraut_control/snapshots/entry-1/p${idx}.jpg`,
        run_day: idx + 1,
      }),
    );
    const payload = makeJournalPayload({ snapshots: snaps });
    const { ctrl, mock } = makeMockComposer({
      composerOpen: true,
      backdateOpen: true,
      composerDraft: makeDraft({
        title: "Initial title",
        content: "Initial note",
        showTrichomes: true,
        trichomeClear: "10",
        trichomeCloudy: "75",
        trichomeAmber: "15",
        showMoreTags: true,
        customTagInput: "pheno-1",
        photoPickerOpen: true,
        photoPickerVisibleCount: Number.NaN,
        snapshotPaths: ["snaps/p0.jpg"],
      }),
    });
    const mounted = mountTemplate(
      renderComposer(
        makeComposerProps({
          composer: ctrl,
          payload,
          mediaUrls: {},
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      const form = queryRequired<HTMLFormElement>(shadow, "#jr-composer-panel");
      expect(form.getAttribute("aria-labelledby")).toBe("jr-composer-title");
      expect(form.hasAttribute("aria-busy")).toBe(false);

      // Optional title input + always-visible Markdown content textarea + live() sync
      const titleInput = queryRequired<HTMLInputElement>(shadow, '[data-composer-title="true"]');
      titleInput.value = "Changed title";
      titleInput.dispatchEvent(new Event("input"));
      expect(mock.updateComposerDraft).toHaveBeenCalledWith({ title: "Changed title" });

      const contentInput = queryRequired<HTMLTextAreaElement>(shadow, "#jr-content-input");
      contentInput.value = "Changed note";
      contentInput.dispatchEvent(new Event("input"));
      expect(mock.updateComposerDraft).toHaveBeenCalledWith({ content: "Changed note" });
      expect(shadow.querySelector('[data-toggle-composer-body="true"]')).toBeNull();

      // Tag picker callbacks
      queryRequired<HTMLButtonElement>(shadow, '[data-journal-tag="training"]').click();
      expect(mock.toggleDraftTag).toHaveBeenCalledWith("composer", "training");
      queryRequired<HTMLButtonElement>(shadow, '[data-toggle-composer-more-tags="true"]').click();
      expect(mock.updateComposerDraft).toHaveBeenCalledWith({ showMoreTags: false });
      const customTag = queryRequired<HTMLInputElement>(
        shadow,
        '[data-composer-custom-tag="true"]',
      );
      customTag.value = "runoff";
      customTag.dispatchEvent(new Event("input"));
      expect(mock.updateComposerDraft).toHaveBeenCalledWith({ customTagInput: "runoff" });
      queryRequired<HTMLButtonElement>(shadow, '[data-composer-add-tag="true"]').click();
      expect(mock.commitDraftCustomTag).toHaveBeenCalledWith("composer");

      // Trichome field callback
      const clearInput = queryRequired<HTMLInputElement>(shadow, '[data-composer-tri="clear"]');
      clearInput.value = "20";
      clearInput.dispatchEvent(new Event("input"));
      expect(mock.updateComposerDraft).toHaveBeenCalledWith({ trichomeClear: "20" });

      // Backdate input links hint via aria-describedby, updates timestamp, and resets cleanly
      const tsInput = queryRequired<HTMLInputElement>(shadow, "#jr-composer-ts");
      expect(tsInput.getAttribute("aria-describedby")).toBe("jr-composer-ts-hint");
      expect(queryRequired<HTMLElement>(shadow, "#jr-composer-ts-hint").textContent?.trim()).toBe(
        EN.date_time_now_hint,
      );
      tsInput.value = "2026-06-14T10:30";
      tsInput.dispatchEvent(new Event("input"));
      expect(mock.setComposerTimestamp).toHaveBeenCalledWith("2026-06-14T10:30");
      queryRequired<HTMLButtonElement>(shadow, '[data-reset-backdate="true"]').click();
      expect(mock.setComposerTimestamp).toHaveBeenCalledWith("");
      expect(mock.toggleBackdate).toHaveBeenCalledWith(false);

      // Photo picker: Load More normalizes NaN visibleCount -> PHOTO_PICKER_PAGE_SIZE * 2
      queryRequired<HTMLButtonElement>(shadow, '[data-picker-load-more="true"]').click();
      expect(mock.updateComposerDraft).toHaveBeenCalledWith({
        photoPickerVisibleCount: PHOTO_PICKER_PAGE_SIZE * 2,
      });

      // Photo picker: valid positive float visibleCount floors cleanly before adding page size
      const finitePicker = makeMockComposer({
        composerOpen: true,
        composerDraft: makeDraft({
          photoPickerOpen: true,
          photoPickerVisibleCount: 10.9,
        }),
      });
      mounted.rerender(renderComposer(makeComposerProps({ composer: finitePicker.ctrl, payload })));
      queryRequired<HTMLButtonElement>(shadow, '[data-picker-load-more="true"]').click();
      expect(finitePicker.mock.updateComposerDraft).toHaveBeenCalledWith({
        photoPickerVisibleCount: 10 + PHOTO_PICKER_PAGE_SIZE,
      });

      // Photo toggle & picked photo remove callbacks
      mounted.rerender(renderComposer(makeComposerProps({ composer: ctrl, payload })));
      queryRequired<HTMLButtonElement>(shadow, '[data-pick-snapshot="snaps/p29.jpg"]').click();
      queryRequired<HTMLButtonElement>(shadow, '[data-remove-picked-photo="snaps/p0.jpg"]').click();
      expect(mock.toggleDraftPhoto).toHaveBeenCalledWith("composer", "snaps/p29.jpg");
      expect(mock.toggleDraftPhoto).toHaveBeenCalledWith("composer", "snaps/p0.jpg");

      // Footer toggle buttons, close button, cancel button, and submit
      queryRequired<HTMLButtonElement>(shadow, '[data-toggle-composer-trichomes="true"]').click();
      expect(mock.toggleComposerTrichomes).toHaveBeenCalledTimes(1);
      queryRequired<HTMLButtonElement>(shadow, '[data-toggle-photo-picker="true"]').click();
      expect(mock.toggleComposerPhotoPicker).toHaveBeenCalledTimes(1);

      queryRequired<HTMLButtonElement>(shadow, ".jr-panel-close").click();
      queryRequired<HTMLButtonElement>(shadow, '.jr-form-btns button[type="button"]').click();
      expect(mock.closePanels).toHaveBeenCalledTimes(2);
      expect(mock.closePanels).toHaveBeenNthCalledWith(1, '[data-toggle-composer="true"]');
      expect(mock.closePanels).toHaveBeenNthCalledWith(2, '[data-toggle-composer="true"]');

      form.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(mock.submitEntry).toHaveBeenCalledTimes(1);

      // Interlock & validation gates: submitting, updatingEntry, blank entityId, invalid archived run_id, invalid trichomes
      const submittingComposer = makeMockComposer({
        composerOpen: true,
        submitting: true,
        composerDraft: makeDraft({ content: "Note" }),
      });
      mounted.rerender(
        renderComposer(
          makeComposerProps({
            composer: submittingComposer.ctrl,
            payload: {
              ...makeJournalPayload(),
              preset_tags: undefined as unknown as JournalPayload["preset_tags"],
              snapshots: undefined as unknown as JournalPayload["snapshots"],
            },
          }),
        ),
      );
      expect(form.getAttribute("aria-busy")).toBe("true");
      const submitBtn = queryRequired<HTMLButtonElement>(shadow, 'button[type="submit"]');
      expect(submitBtn.disabled).toBe(true);
      expect(submitBtn.textContent).toContain(EN.saving);
      expect(submitBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:loading");
      // Backdate toggle button works when backdate box is collapsed on active run
      queryRequired<HTMLButtonElement>(shadow, '[data-toggle-backdate="true"]').click();
      expect(submittingComposer.mock.toggleBackdate).toHaveBeenCalledWith(false);

      // updatingEntry interlock disables composer submit
      const updatingComposer = makeMockComposer({
        composerOpen: true,
        updatingEntry: true,
        composerDraft: makeDraft({ content: "Note" }),
      });
      mounted.rerender(renderComposer(makeComposerProps({ composer: updatingComposer.ctrl })));
      expect(submitBtn.disabled).toBe(true);

      // Whitespace entityId disables submit
      const validComposer = makeMockComposer({
        composerOpen: true,
        composerDraft: makeDraft({ content: "Note" }),
      });
      mounted.rerender(
        renderComposer(makeComposerProps({ composer: validComposer.ctrl, entityId: "   " })),
      );
      expect(submitBtn.disabled).toBe(true);

      // Archived run with invalid run_id ("current" or "") disables submit and shows archived hint
      mounted.rerender(
        renderComposer(
          makeComposerProps({
            composer: validComposer.ctrl,
            run: makeRun({ status: "completed", run_id: "current" }),
          }),
        ),
      );
      expect(submitBtn.disabled).toBe(true);
      expect(shadow.querySelector('[data-reset-backdate="true"]')).toBeNull();
      expect(queryRequired<HTMLElement>(shadow, "#jr-composer-ts-hint").textContent?.trim()).toBe(
        EN.backdate_archived_hint,
      );

      // Archived run with valid run_id enables submit
      mounted.rerender(
        renderComposer(
          makeComposerProps({
            composer: validComposer.ctrl,
            run: makeRun({ status: "completed", run_id: "run-001" }),
          }),
        ),
      );
      expect(submitBtn.disabled).toBe(false);

      // Invalid trichome sum renders role="alert" and disables submit
      const badTriComposer = makeMockComposer({
        composerOpen: true,
        composerDraft: makeDraft({
          content: "Loupe check",
          showTrichomes: true,
          trichomeClear: "10",
          trichomeCloudy: "60",
          trichomeAmber: "10",
        }),
      });
      mounted.rerender(renderComposer(makeComposerProps({ composer: badTriComposer.ctrl })));
      expect(shadow.querySelector('[role="alert"]')).not.toBeNull();
      expect(submitBtn.disabled).toBe(true);

      assertPanelMarkupHygiene(shadow);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderExportPanel", () => {
  function makeExportProps(overrides: Partial<ExportPanelProps> = {}): ExportPanelProps {
    const { ctrl } = makeMockExport();
    return {
      exportCtrl: ctrl,
      runsCount: 2,
      exportDisabled: false,
      zipAvailable: true,
      labels: EN,
      ...overrides,
    };
  }

  it("returns nothing when closed", () => {
    const { ctrl } = makeMockExport({ open: false });
    const mounted = mountTemplate(renderExportPanel(makeExportProps({ exportCtrl: ctrl })));
    try {
      expect(mounted.shadow.querySelector('[data-export-panel="true"]')).toBeNull();
    } finally {
      mounted.cleanup();
    }
  });

  it("validates finite runsCount, ZIP URL safety, downloading aria-busy per format, and live() checkbox sync", () => {
    const { ctrl, mock } = makeMockExport({
      open: true,
      scope: "unknown" as unknown as "run",
      includeHourly: true,
      downloading: false,
      // Stale downloadingFormat while downloading=false must never spin an icon
      downloadingFormat: "markdown",
    });
    const mounted = mountTemplate(
      renderExportPanel(
        makeExportProps({
          exportCtrl: ctrl,
          runsCount: 2,
          zipAvailable: true,
          zipUrl: "/api/kraut_control/export_zip/entry-1/run-002",
          zipContentsText: "   ",
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      const panel = queryRequired<HTMLElement>(shadow, "#jr-export-panel");
      expect(panel.getAttribute("role")).toBe("region");
      expect(panel.getAttribute("aria-labelledby")).toBe("jr-export-title");
      expect(panel.hasAttribute("aria-busy")).toBe(false);

      // Unknown scope defaults to "run"
      const runScopeBtn = queryRequired<HTMLButtonElement>(shadow, '[data-export-scope="run"]');
      const allScopeBtn = queryRequired<HTMLButtonElement>(shadow, '[data-export-scope="all"]');
      expect(runScopeBtn.getAttribute("aria-pressed")).toBe("true");
      expect(allScopeBtn.getAttribute("aria-pressed")).toBe("false");
      runScopeBtn.click();
      allScopeBtn.click();
      expect(mock.setScope).toHaveBeenNthCalledWith(1, "run");
      expect(mock.setScope).toHaveBeenNthCalledWith(2, "all");

      // Stale downloadingFormat with downloading=false shows static icon and no aria-busy
      const mdBtn = queryRequired<HTMLButtonElement>(shadow, '[data-journal-export="markdown"]');
      const jsonBtn = queryRequired<HTMLButtonElement>(shadow, '[data-journal-export="json"]');
      const zipBtn = queryRequired<HTMLButtonElement>(shadow, '[data-journal-export="zip"]');
      expect(mdBtn.hasAttribute("aria-busy")).toBe(false);
      expect(mdBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:language-markdown-outline",
      );
      expect(
        queryRequired<HTMLElement>(shadow, '[data-zip-info-tooltip="true"]').getAttribute("text"),
      ).toBe(EN.export_zip_tooltip);

      // Action clicks & close button
      mdBtn.click();
      jsonBtn.click();
      zipBtn.click();
      expect(mock.download).toHaveBeenNthCalledWith(1, "markdown");
      expect(mock.download).toHaveBeenNthCalledWith(2, "json");
      expect(mock.download).toHaveBeenNthCalledWith(3, "zip");
      queryRequired<HTMLButtonElement>(shadow, ".jr-panel-close").click();
      expect(mock.close).toHaveBeenCalledWith(true);

      // Hourly checkbox explicit label/id + live() sync
      const hourlyCb = queryRequired<HTMLInputElement>(shadow, "#jr-export-hourly");
      expect(shadow.querySelector('label[for="jr-export-hourly"]')).not.toBeNull();
      hourlyCb.checked = false;
      hourlyCb.dispatchEvent(new Event("change"));
      expect(mock.setIncludeHourly).toHaveBeenCalledWith(false);
      // Re-rendering with includeHourly=true restores DOM checked via live()
      mounted.rerender(renderExportPanel(makeExportProps({ exportCtrl: ctrl })));
      expect(hourlyCb.checked).toBe(true);

      // Non-finite or <= 1 runsCount hides scope selector
      for (const badCount of [0, 1, 1.9, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
        mounted.rerender(
          renderExportPanel(makeExportProps({ exportCtrl: ctrl, runsCount: badCount })),
        );
        expect(shadow.querySelector('[data-export-scope="run"]')).toBeNull();
      }

      // Unsafe zipUrl hides ZIP button even if zipAvailable=true
      for (const badZipUrl of [
        "",
        null,
        "https://evil.example/export.zip",
        "javascript:alert(1)",
        "/api/kraut_control/export_zip/entry-1/../secret",
        "/api/other/entry-1/run-002",
      ]) {
        mounted.rerender(
          renderExportPanel(
            makeExportProps({
              exportCtrl: ctrl,
              zipAvailable: true,
              zipUrl: badZipUrl,
            }),
          ),
        );
        expect(shadow.querySelector('[data-journal-export="zip"]')).toBeNull();
      }

      // Omitting zipUrl preserves backward compatibility with zipAvailable=true/false
      mounted.rerender(
        renderExportPanel(
          makeExportProps({
            exportCtrl: ctrl,
            zipAvailable: true,
            zipContentsText: "Custom summary",
          }),
        ),
      );
      expect(shadow.querySelector('[data-journal-export="zip"]')).not.toBeNull();
      expect(
        queryRequired<HTMLElement>(shadow, '[data-zip-info-tooltip="true"]').getAttribute("text"),
      ).toBe("Custom summary");
      mounted.rerender(
        renderExportPanel(makeExportProps({ exportCtrl: ctrl, zipAvailable: false })),
      );
      expect(shadow.querySelector('[data-journal-export="zip"]')).toBeNull();

      // Active download per format sets aria-busy + spinner on matching button and disables all actions
      for (const fmt of ["markdown", "json", "zip"] as const) {
        const dl = makeMockExport({
          open: true,
          scope: "all",
          downloading: true,
          downloadingFormat: fmt,
        });
        mounted.rerender(
          renderExportPanel(
            makeExportProps({
              exportCtrl: dl.ctrl,
              runsCount: 3,
              exportDisabled: false,
              zipAvailable: true,
            }),
          ),
        );
        expect(panel.getAttribute("aria-busy")).toBe("true");
        expect(queryRequired<HTMLInputElement>(shadow, "#jr-export-hourly").disabled).toBe(true);
        expect(
          queryRequired<HTMLButtonElement>(shadow, '[data-export-scope="all"]').getAttribute(
            "aria-pressed",
          ),
        ).toBe("true");
        for (const candidate of ["markdown", "json", "zip"] as const) {
          const btn = queryRequired<HTMLButtonElement>(
            shadow,
            `[data-journal-export="${candidate}"]`,
          );
          expect(btn.disabled).toBe(true);
          expect(btn.getAttribute("aria-busy")).toBe(candidate === fmt ? "true" : null);
          expect(btn.querySelector("ha-icon")?.classList.contains("jr-spin")).toBe(
            candidate === fmt,
          );
          expect(btn.querySelector("ha-icon")?.getAttribute("icon") === "mdi:loading").toBe(
            candidate === fmt,
          );
        }
      }

      assertPanelMarkupHygiene(shadow);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderLightbox", () => {
  function makeLightboxProps(overrides: Partial<LightboxProps> = {}): LightboxProps {
    const { ctrl: lightboxCtrl } = makeMockLightbox();
    const { ctrl: composerCtrl } = makeMockComposer();
    return {
      lightboxCtrl,
      composerCtrl,
      timeline: [
        makeJournalTimelineItem({
          entry_id: "entry-1",
          content: "Canopy fill",
          starred: false,
          media: [
            makeJournalMediaItem({
              file_path: "snapshots/main_tent/run_002/day014.jpg",
              image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
              source: "camera",
              camera_label: "Top View",
              exclude_from_timelapse: false,
            }),
          ],
        }),
      ],
      mediaUrls: {
        "/api/kraut_control/snapshots/entry-1/day014.jpg": "blob:lb-ok",
      },
      mediaFailed: false,
      labels: EN,
      onEditFullEntry: vi.fn(),
      onImageError: vi.fn(),
      onRetryMedia: vi.fn(),
      ...overrides,
    };
  }

  it("returns nothing when lightboxCtrl.media is null", () => {
    const { ctrl: lightboxCtrl } = makeMockLightbox({ media: null });
    const mounted = mountTemplate(renderLightbox(makeLightboxProps({ lightboxCtrl })));
    try {
      expect(mounted.shadow.querySelector("dialog")).toBeNull();
    } finally {
      mounted.cleanup();
    }
  });

  it("enforces Object.hasOwn and strict safe media URL validation on stage photos and timelapses", () => {
    const onImageError = vi.fn();
    const onRetryMedia = vi.fn();
    const mounted = mountTemplate(
      renderLightbox(makeLightboxProps({ onImageError, onRetryMedia })),
    );
    try {
      const { shadow } = mounted;
      const validPath = "/api/kraut_control/snapshots/entry-1/day014.jpg";
      const tlPath = "/api/kraut_control/timelapse/entry-1/run-002/timelapse.gif";

      // Safe URL formats render <img> with decoding="async" and wire onImageError
      for (const [mediaPath, safeSrc] of [
        [validPath, "blob:lb-1"],
        [validPath, "/api/kraut_control/snapshots/entry-1/day014.jpg?authSig=tok"],
        [validPath, "https://ha.example.com/snap.jpg"],
        [validPath, "http://192.168.1.5:8123/local/snap.jpg"],
        [validPath, "data:image/webp;base64,UklGRh4AAABXRUJQ"],
        [tlPath, "blob:timelapse-gif"],
      ] as const) {
        const { ctrl: lbCtrl } = makeMockLightbox({
          media: {
            path: mediaPath,
            entryId: null,
            filePath: null,
            title: "Media Preview",
            subtitle: "",
            snapshotIndex: null,
          },
        });
        mounted.rerender(
          renderLightbox(
            makeLightboxProps({
              lightboxCtrl: lbCtrl,
              mediaUrls: { [mediaPath]: safeSrc },
              mediaFailed: false,
              onImageError,
              onRetryMedia,
            }),
          ),
        );
        const img = queryRequired<HTMLImageElement>(shadow, ".jr-lightbox-stage img");
        expect(img.getAttribute("src")).toBe(safeSrc);
        expect(img.getAttribute("decoding")).toBe("async");
      }

      // Image error event forwards safeMediaPath
      queryRequired<HTMLImageElement>(shadow, ".jr-lightbox-stage img").dispatchEvent(
        new Event("error"),
      );
      expect(onImageError).toHaveBeenCalledWith(tlPath);

      // Pending safe path without mediaUrls entry renders placeholder (not error)
      const { ctrl: pendingLb } = makeMockLightbox({
        media: {
          path: tlPath,
          entryId: null,
          filePath: null,
          title: "Timelapse",
          subtitle: "   ",
          snapshotIndex: null,
        },
      });
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: pendingLb,
            mediaUrls: {},
            mediaFailed: false,
          }),
        ),
      );
      expect(shadow.querySelector(".jr-lightbox-stage img")).toBeNull();
      expect(shadow.querySelector('[data-lightbox-error="true"]')).toBeNull();
      expect(shadow.querySelector(".kc-lb-placeholder")).not.toBeNull();
      expect(shadow.querySelector(".jr-lightbox-sub")).toBeNull();

      // Prototype keys and unsafe paths on lb.path NEVER resolve mediaUrls and omit Retry
      for (const unsafePath of [
        ...OBJECT_PROTOTYPE_KEYS,
        "",
        "   ",
        "/",
        "/?query=1",
        "//evil.example/snap.jpg",
        "javascript:alert(1)",
        "/api/kraut_control/snapshots/entry-1/../secret.jpg",
        "/api/kraut_control/snapshots/entry-1/%2e%2e/secret.jpg",
        "/api/kraut_control/snapshots/entry-1/bad%00.jpg",
        "/api/kraut_control/snapshots/entry-1/%ZZ.jpg",
        "/api/kraut_control/snapshots/entry-1/space name.jpg",
      ]) {
        const { ctrl: badLb } = makeMockLightbox({
          media: {
            path: unsafePath,
            entryId: null,
            filePath: null,
            title: "Unsafe",
            subtitle: "",
            snapshotIndex: null,
          },
        });
        mounted.rerender(
          renderLightbox(
            makeLightboxProps({
              lightboxCtrl: badLb,
              mediaUrls: { [unsafePath]: "blob:should-not-resolve" },
              mediaFailed: false,
              onRetryMedia,
            }),
          ),
        );
        expect(shadow.querySelector(".jr-lightbox-stage img")).toBeNull();
        expect(shadow.querySelector('[data-lightbox-error="true"]')).not.toBeNull();
        expect(shadow.querySelector('[data-lightbox-retry="true"]')).toBeNull();
      }

      // Safe lb.path with unsafe mediaUrls[path] fails closed AND offers Retry for the safe path
      for (const unsafeSrc of [
        "javascript:alert(1)",
        "data:image/svg+xml;base64,PHN2Zy8+",
        "data:text/html,<script>alert(1)</script>",
        "//evil.example/snap.jpg",
        "https://user:pass@evil.example/snap.jpg",
        "/api/kraut_control/snapshots/entry-1/../secret.jpg",
        "\n/api/kraut_control/snapshots/entry-1/day014.jpg",
        "blob:",
        "",
        123 as unknown as string,
      ]) {
        const { ctrl: lbCtrl } = makeMockLightbox({
          media: {
            path: validPath,
            entryId: null,
            filePath: null,
            title: "Corrupt Src",
            subtitle: "",
            snapshotIndex: null,
          },
        });
        mounted.rerender(
          renderLightbox(
            makeLightboxProps({
              lightboxCtrl: lbCtrl,
              mediaUrls: { [validPath]: unsafeSrc },
              mediaFailed: false,
              onRetryMedia,
            }),
          ),
        );
        expect(shadow.querySelector(".jr-lightbox-stage img")).toBeNull();
        expect(shadow.querySelector('[data-lightbox-error="true"]')).not.toBeNull();
        expect(shadow.querySelector('[data-lightbox-retry="true"]')).not.toBeNull();
      }

      // Clicking Retry invokes onRetryMedia with the validated path
      queryRequired<HTMLButtonElement>(shadow, '[data-lightbox-retry="true"]').click();
      expect(onRetryMedia).toHaveBeenCalledWith(validPath);

      // Explicit mediaFailed=true overrides even a cached safe URL
      const { ctrl: failedLb } = makeMockLightbox();
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: failedLb,
            mediaUrls: { [validPath]: "blob:cached-stale" },
            mediaFailed: true,
            onRetryMedia,
          }),
        ),
      );
      expect(shadow.querySelector(".jr-lightbox-stage img")).toBeNull();
      expect(shadow.querySelector('[data-lightbox-error="true"]')).not.toBeNull();

      // Nullish mediaUrls map fails gracefully without throwing
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: failedLb,
            mediaUrls: null as unknown as Record<string, string>,
            mediaFailed: false,
          }),
        ),
      );
      expect(shadow.querySelector(".kc-lb-placeholder")).not.toBeNull();
    } finally {
      mounted.cleanup();
    }
  });

  it("gates lightbox navigation on >= 2 snapshots with non-empty image_url and compacts counter", () => {
    const snapA = makeSnap({
      file_path: "snaps/a.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/a.jpg",
    });
    const snapEmpty = makeSnap({
      file_path: "snaps/empty.jpg",
      image_url: "   ",
    });
    const snapNull = makeSnap({
      file_path: "snaps/null.jpg",
      image_url: null,
    });
    const snapB = makeSnap({
      file_path: "snaps/b.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/b.jpg",
    });

    const mounted = mountTemplate(renderLightbox(makeLightboxProps()));
    try {
      const { shadow } = mounted;

      // Only 1 snapshot with non-empty image_url among 3 entries -> nav MUST stay hidden
      const oneValid = makeMockLightbox({
        activeSnapshots: [snapA, snapEmpty, snapNull, null as unknown as JournalSnapshotItem],
        media: {
          path: "/api/kraut_control/snapshots/entry-1/a.jpg",
          entryId: null,
          filePath: null,
          title: "Single openable",
          subtitle: "",
          snapshotIndex: 0,
        },
      });
      mounted.rerender(renderLightbox(makeLightboxProps({ lightboxCtrl: oneValid.ctrl })));
      expect(shadow.querySelector(".jr-lightbox-nav")).toBeNull();

      // Invalid/out-of-range snapshotIndex values hide nav even when >= 2 openable snapshots exist
      for (const badIdx of [null, -1, 1.5, Number.NaN, 2]) {
        const badIdxLb = makeMockLightbox({
          activeSnapshots: [snapA, snapB],
          media: {
            path: "/api/kraut_control/snapshots/entry-1/a.jpg",
            entryId: null,
            filePath: null,
            title: "Bad index",
            subtitle: "",
            snapshotIndex: badIdx,
          },
        });
        mounted.rerender(renderLightbox(makeLightboxProps({ lightboxCtrl: badIdxLb.ctrl })));
        expect(shadow.querySelector(".jr-lightbox-nav")).toBeNull();
      }

      // 3 snapshots with 2 openable [snapA, snapEmpty, snapB]: at index 2 displays "2 / 2"
      const twoOfThree = makeMockLightbox({
        activeSnapshots: [snapA, snapEmpty, snapB],
        media: {
          path: "/api/kraut_control/snapshots/entry-1/b.jpg",
          entryId: null,
          filePath: null,
          title: "Second openable",
          subtitle: "",
          snapshotIndex: 2,
        },
      });
      mounted.rerender(renderLightbox(makeLightboxProps({ lightboxCtrl: twoOfThree.ctrl })));
      const nav = queryRequired<HTMLElement>(shadow, ".jr-lightbox-nav");
      expect(nav.textContent).toContain("2 / 2");
      queryRequired<HTMLButtonElement>(shadow, '[data-lightbox-prev="true"]').click();
      queryRequired<HTMLButtonElement>(shadow, '[data-lightbox-next="true"]').click();
      expect(twoOfThree.mock.step).toHaveBeenNthCalledWith(1, -1);
      expect(twoOfThree.mock.step).toHaveBeenNthCalledWith(2, 1);

      // Synthetic snapshotIndex pointing at the empty slot clamps safely to "1 / 2"
      const atEmptySlot = makeMockLightbox({
        activeSnapshots: [snapA, snapEmpty, snapB],
        media: {
          path: "/api/kraut_control/snapshots/entry-1/a.jpg",
          entryId: null,
          filePath: null,
          title: "Fallback slot",
          subtitle: "",
          snapshotIndex: 1,
        },
      });
      mounted.rerender(renderLightbox(makeLightboxProps({ lightboxCtrl: atEmptySlot.ctrl })));
      expect(queryRequired<HTMLElement>(shadow, ".jr-lightbox-nav").textContent).toContain("1 / 2");
    } finally {
      mounted.cleanup();
    }
  });

  it("anchors toggle aria-labels to aria-pressed, supports all removal modes, action errors, busy state, and live() caption editing", () => {
    const onEditFullEntry = vi.fn();
    const fp = "snapshots/main_tent/run_002/day014.jpg";
    const { ctrl: composerCtrl, mock: composerMock } = makeMockComposer();
    const { ctrl: lbCtrl, mock: lbMock } = makeMockLightbox({
      confirmDelete: false,
      actionError: "  ",
      noteDraft: "Canopy fill",
    });

    const timelineUnstarred: JournalTimelineItem[] = [
      makeJournalTimelineItem({
        entry_id: "entry-1",
        content: "Canopy fill",
        starred: false,
        media: [
          makeJournalMediaItem({
            file_path: fp,
            image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
            source: "camera",
            camera_label: "Top View",
            exclude_from_timelapse: false,
          }),
        ],
      }),
    ];

    const mounted = mountTemplate(
      renderLightbox(
        makeLightboxProps({
          lightboxCtrl: lbCtrl,
          composerCtrl,
          timeline: timelineUnstarred,
          onEditFullEntry,
        }),
      ),
    );
    try {
      const { shadow } = mounted;

      // Blank actionError renders no alert; camera pill shows resolved label
      expect(shadow.querySelector('[data-lightbox-action-error="true"]')).toBeNull();
      expect(queryRequired<HTMLElement>(shadow, '[data-lightbox-camera="true"]').textContent).toBe(
        "Top View",
      );

      // Unstarred / included toggle states: aria-label stays anchored, title reflects next action
      const starBtn = queryRequired<HTMLButtonElement>(shadow, '[data-lightbox-star="true"]');
      const exclBtn = queryRequired<HTMLButtonElement>(shadow, '[data-lightbox-exclude="true"]');
      const delBtn = queryRequired<HTMLButtonElement>(shadow, '[data-lightbox-delete="true"]');
      expect(starBtn.getAttribute("aria-pressed")).toBe("false");
      expect(starBtn.getAttribute("aria-label")).toBe(EN.star_entry);
      expect(starBtn.getAttribute("title")).toBe(EN.star_entry);
      expect(exclBtn.getAttribute("aria-pressed")).toBe("false");
      expect(exclBtn.getAttribute("aria-label")).toBe(EN.exclude_timelapse);
      expect(exclBtn.getAttribute("title")).toBe(EN.exclude_timelapse);
      expect(delBtn.getAttribute("aria-expanded")).toBe("false");
      expect(delBtn.getAttribute("data-removal-mode")).toBe("delete_keep_entry");

      // Header button clicks invoke composer/lightbox callbacks
      starBtn.click();
      expect(composerMock.patchEntry).toHaveBeenCalledWith("entry-1", { starred: true });
      exclBtn.click();
      expect(composerMock.patchEntry).toHaveBeenCalledWith("entry-1", {
        mediaExcludeFromTimelapse: { [fp]: true },
      });
      queryRequired<HTMLButtonElement>(shadow, '[data-lightbox-edit-entry="true"]').click();
      expect(onEditFullEntry).toHaveBeenCalledWith("entry-1");
      delBtn.click();
      expect(lbMock.toggleConfirmDelete).toHaveBeenCalledTimes(1);

      // Starred + excluded states keep aria-label anchored to pressed semantics while title updates
      const timelineStarredShared: JournalTimelineItem[] = [
        makeJournalTimelineItem({
          entry_id: "entry-1",
          content: "Canopy fill",
          starred: true,
          media: [
            makeJournalMediaItem({
              file_path: fp,
              image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
              source: "camera",
              camera_label: "   ",
              exclude_from_timelapse: true,
            }),
          ],
        }),
        makeJournalTimelineItem({
          entry_id: "entry-2",
          content: "Second reference",
          media: [
            makeJournalMediaItem({
              file_path: fp,
              image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
            }),
          ],
        }),
      ];
      const confirmLb = makeMockLightbox({
        confirmDelete: true,
        actionError: "Star update failed",
        noteDraft: "Updated note",
        activeSnapshots: [makeSnap({ file_path: fp, camera_label: "Fallback Snap Cam" })],
      });
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: confirmLb.ctrl,
            composerCtrl,
            timeline: timelineStarredShared,
            labels: DE,
          }),
        ),
      );
      expect(starBtn.getAttribute("aria-pressed")).toBe("true");
      expect(starBtn.getAttribute("aria-label")).toBe(DE.star_entry);
      expect(starBtn.getAttribute("title")).toBe(DE.unstar_entry);
      expect(exclBtn.getAttribute("aria-pressed")).toBe("true");
      expect(exclBtn.getAttribute("aria-label")).toBe(DE.exclude_timelapse);
      expect(exclBtn.getAttribute("title")).toBe(DE.include_timelapse);
      expect(delBtn.getAttribute("aria-expanded")).toBe("true");
      expect(delBtn.getAttribute("data-removal-mode")).toBe("unlink_shared");
      expect(delBtn.getAttribute("aria-label")).toBe(DE.unlink_snapshot_btn);
      // Camera label falls back past blank entryMedia.camera_label to activeSnap.camera_label
      expect(queryRequired<HTMLElement>(shadow, '[data-lightbox-camera="true"]').textContent).toBe(
        "Fallback Snap Cam",
      );

      // Action error alert + unlink_shared confirm bar render simultaneously
      const errBanner = queryRequired<HTMLElement>(shadow, '[data-lightbox-action-error="true"]');
      expect(errBanner.getAttribute("role")).toBe("alert");
      expect(errBanner.textContent).toContain("Star update failed");
      queryRequired<HTMLButtonElement>(shadow, '[data-dismiss-lightbox-error="true"]').click();
      expect(confirmLb.mock.dismissActionError).toHaveBeenCalledTimes(1);

      const confirmBar = queryRequired<HTMLElement>(
        shadow,
        '[data-confirm-lightbox-delete="true"]',
      );
      expect(confirmBar.classList.contains("is-warn")).toBe(true);
      expect(confirmBar.textContent).toContain(DE.confirm_unlink_shared_snapshot);
      queryRequired<HTMLButtonElement>(shadow, '[data-confirm-lightbox-cancel="true"]').click();
      expect(confirmLb.mock.cancelConfirmDelete).toHaveBeenCalledTimes(1);
      queryRequired<HTMLButtonElement>(shadow, '[data-confirm-lightbox-yes="true"]').click();
      expect(composerMock.removeMediaFromEntry).toHaveBeenCalledWith("entry-1", fp);

      // Caption form: input updates draft, submit invokes patchEntry and markNoteSaved callback
      const noteInput = queryRequired<HTMLInputElement>(
        shadow,
        '[data-lightbox-note-input="true"]',
      );
      noteInput.value = "Draft typing";
      noteInput.dispatchEvent(new Event("input"));
      expect(confirmLb.mock.setNoteDraft).toHaveBeenCalledWith("Draft typing");
      // live() restores DOM input to controller noteDraft on re-render
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: confirmLb.ctrl,
            composerCtrl,
            timeline: timelineStarredShared,
            labels: DE,
          }),
        ),
      );
      expect(noteInput.value).toBe("Updated note");

      composerMock.patchEntry.mockImplementationOnce(
        (_id: string, _patch: unknown, onSuccess?: () => void) => {
          onSuccess?.();
        },
      );
      const captionForm = queryRequired<HTMLFormElement>(
        shadow,
        '[data-lightbox-caption-form="true"]',
      );
      captionForm.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(composerMock.patchEntry).toHaveBeenLastCalledWith(
        "entry-1",
        { content: "Updated note" },
        expect.any(Function),
      );
      expect(confirmLb.mock.markNoteSaved).toHaveBeenCalledWith("entry-1", "Updated note");

      // Unchanged caption submit is guarded as a no-op even when dispatched programmatically
      const unchangedCallsBefore = composerMock.patchEntry.mock.calls.length;
      const unchangedLb = makeMockLightbox({
        noteDraft: "  Canopy fill  ",
      });
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: unchangedLb.ctrl,
            composerCtrl,
            timeline: timelineUnstarred,
          }),
        ),
      );
      expect(
        queryRequired<HTMLButtonElement>(shadow, '[data-lightbox-save-note="true"]').disabled,
      ).toBe(true);
      captionForm.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(composerMock.patchEntry.mock.calls.length).toBe(unchangedCallsBefore);

      // Busy state disables all edit/confirm/caption controls, sets aria-busy, and blocks submit
      const busyComposer = makeMockComposer({ updatingEntry: true });
      const busyLb = makeMockLightbox({
        confirmDelete: true,
        noteDraft: "Different draft",
      });
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: busyLb.ctrl,
            composerCtrl: busyComposer.ctrl,
            timeline: [],
          }),
        ),
      );
      expect(
        queryRequired<HTMLElement>(shadow, '[data-confirm-lightbox-delete="true"]').getAttribute(
          "aria-busy",
        ),
      ).toBe("true");
      expect(
        queryRequired<HTMLElement>(shadow, '[data-confirm-lightbox-delete="true"]').textContent,
      ).toContain(EN.confirm_delete_snapshot);
      expect(captionForm.getAttribute("aria-busy")).toBe("true");
      expect(
        queryRequired<HTMLInputElement>(shadow, '[data-lightbox-note-input="true"]').disabled,
      ).toBe(true);
      captionForm.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(busyComposer.mock.patchEntry).not.toHaveBeenCalled();

      // delete_keep_entry confirm text when single owner entry has text
      const keepEntryLb = makeMockLightbox({
        confirmDelete: true,
        activeSnapshots: [
          makeSnap({ file_path: fp, source: "upload", camera_label: null, note: "Snap note" }),
        ],
        media: {
          path: "/api/kraut_control/snapshots/entry-1/day014.jpg",
          entryId: "entry-1",
          filePath: fp,
          source: "upload",
          title: "Upload",
          subtitle: "",
          snapshotIndex: null,
          cameraLabel: "LB Cam",
        },
      });
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: keepEntryLb.ctrl,
            composerCtrl,
            timeline: [
              makeJournalTimelineItem({
                entry_id: "entry-1",
                content: "Keep note",
                media: [
                  makeJournalMediaItem({ file_path: fp, source: "upload", camera_label: null }),
                ],
              }),
            ],
          }),
        ),
      );
      expect(shadow.querySelector('[data-lightbox-exclude="true"]')).toBeNull();
      expect(queryRequired<HTMLElement>(shadow, '[data-lightbox-camera="true"]').textContent).toBe(
        "LB Cam",
      );
      expect(
        queryRequired<HTMLElement>(shadow, '[data-confirm-lightbox-delete="true"]').textContent,
      ).toContain(EN.confirm_unlink_snapshot_keep_entry);

      // Blank entryId / filePath hides edit controls, confirm bar, caption bar, and falls back cameraLabel cleanly
      const readOnlyLb = makeMockLightbox({
        confirmDelete: true,
        activeSnapshots: [null as unknown as JournalSnapshotItem],
        media: {
          path: "/api/kraut_control/snapshots/entry-1/day014.jpg",
          entryId: "   ",
          filePath: "   ",
          title: "Read only",
          subtitle: "",
          snapshotIndex: null,
          cameraLabel: "   ",
        },
      });
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: readOnlyLb.ctrl,
            composerCtrl,
            timeline: [],
          }),
        ),
      );
      expect(shadow.querySelector('[data-lightbox-star="true"]')).toBeNull();
      expect(shadow.querySelector('[data-lightbox-caption-form="true"]')).toBeNull();
      expect(shadow.querySelector('[data-confirm-lightbox-delete="true"]')).toBeNull();
      expect(shadow.querySelector('[data-lightbox-camera="true"]')).toBeNull();

      // Close button invokes lightboxCtrl.close()
      queryRequired<HTMLButtonElement>(shadow, '[data-close-lightbox="true"]').click();
      expect(readOnlyLb.mock.close).toHaveBeenCalledTimes(1);

      // Action error without confirmDelete renders alert alone without confirm bar
      const errOnlyLb = makeMockLightbox({
        confirmDelete: false,
        actionError: "Only error banner",
      });
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: errOnlyLb.ctrl,
            composerCtrl,
            timeline: timelineUnstarred,
          }),
        ),
      );
      expect(
        queryRequired<HTMLElement>(shadow, '[data-lightbox-action-error="true"]').textContent,
      ).toContain("Only error banner");
      expect(shadow.querySelector('[data-confirm-lightbox-delete="true"]')).toBeNull();

      // Media source fallback chain when owningEntry and activeSnap are absent (falls back to lb.source -> "camera")
      const fallbackSourceLb = makeMockLightbox({
        activeSnapshots: [],
        media: {
          path: "/api/kraut_control/snapshots/entry-1/day014.jpg",
          entryId: "orphan-1",
          filePath: "snaps/orphan.jpg",
          title: "Orphan",
          subtitle: "",
          snapshotIndex: null,
          cameraLabel: null,
        },
      });
      mounted.rerender(
        renderLightbox(
          makeLightboxProps({
            lightboxCtrl: fallbackSourceLb.ctrl,
            composerCtrl,
            timeline: [],
          }),
        ),
      );
      expect(shadow.querySelector('[data-lightbox-exclude="true"]')).not.toBeNull();

      assertPanelMarkupHygiene(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("protects multiline Markdown & AI notes from single-line stripping, shows title-only context, and spins on timelapse generation", () => {
    const { ctrl: composerCtrl } = makeMockComposer();
    const onEditFullEntry = vi.fn();
    const makeBaseProps = (
      lbCtrl: JournalLightboxController,
      timeline: JournalTimelineItem[],
      labels: JournalCardLabels = EN,
    ): LightboxProps => ({
      lightboxCtrl: lbCtrl,
      composerCtrl,
      timeline,
      mediaUrls: { "/api/kraut_control/snapshots/entry-1/day014.jpg": "blob:ok" },
      labels,
      onEditFullEntry,
      onImageError: vi.fn(),
      onRetryMedia: vi.fn(),
    });

    // 1. Multiline Markdown entry renders read-only preview + 1-tap full edit, NO <input type="text">
    const multilineEntry = makeJournalTimelineItem({
      entry_id: "entry-1",
      title: "Week 4 Feed",
      content: "## Feeding Notes\n- **EC**: 1.6\n- pH: 5.9",
      media: [makeJournalMediaItem({ file_path: "snapshots/main_tent/run_002/day014.jpg" })],
    });
    const mlLb = makeMockLightbox({ noteDraft: multilineEntry.content });
    const mounted = mountTemplate(renderLightbox(makeBaseProps(mlLb.ctrl, [multilineEntry])));
    try {
      const { shadow } = mounted;
      expect(shadow.querySelector('[data-lightbox-note-input="true"]')).toBeNull();
      expect(shadow.querySelector('[data-lightbox-caption-readonly="true"]')).not.toBeNull();
      expect(
        shadow.querySelector('[data-lightbox-caption-title="true"]')?.textContent?.trim(),
      ).toBe("Week 4 Feed");
      expect(
        shadow.querySelector('[data-lightbox-caption-excerpt="true"]')?.textContent?.trim(),
      ).toBe("Feeding Notes");
      shadow.querySelector<HTMLButtonElement>('[data-lightbox-edit-caption="true"]')?.click();
      expect(onEditFullEntry).toHaveBeenCalledWith("entry-1");

      // 2. AI entry (even single-line) renders read-only preview + 1-tap full edit
      const aiEntry = makeJournalTimelineItem({
        entry_id: "entry-1",
        title: "AI Grow Check",
        content: "VPD slightly high during peak light.",
        ai_metadata: { source: "ai", focus: "climate", ai_task_entity: "ai_task.gemini" },
        media: [makeJournalMediaItem({ file_path: "snapshots/main_tent/run_002/day014.jpg" })],
      });
      mounted.rerender(renderLightbox(makeBaseProps(mlLb.ctrl, [aiEntry])));
      expect(shadow.querySelector('[data-lightbox-note-input="true"]')).toBeNull();
      expect(shadow.querySelector('[data-lightbox-caption-readonly="true"]')).not.toBeNull();

      // 3. Title-only photo entry shows title in read-only caption context alongside inline caption input
      const titleOnlyEntry = makeJournalTimelineItem({
        entry_id: "entry-1",
        title: "Week 3 defoliation",
        content: "",
        media: [makeJournalMediaItem({ file_path: "snapshots/main_tent/run_002/day014.jpg" })],
      });
      const titleOnlyLb = makeMockLightbox({ noteDraft: "" });
      mounted.rerender(renderLightbox(makeBaseProps(titleOnlyLb.ctrl, [titleOnlyEntry])));
      expect(shadow.querySelector('[data-lightbox-note-input="true"]')).not.toBeNull();
      expect(
        shadow.querySelector('[data-lightbox-caption-title="true"]')?.textContent?.trim(),
      ).toBe("Week 3 defoliation");

      // 4. Timelapse lightbox while generating renders spinning mdi:loading + localized generating text
      const tlLb = makeMockLightbox({
        media: {
          path: "/api/kraut_control/timelapse/entry-1/current.gif",
          entryId: null,
          filePath: null,
          title: "Run timelapse · Summer",
          subtitle: "12 photos · paced by grow day",
          snapshotIndex: null,
          isTimelapse: true,
        },
        activeSnapshots: [],
      });
      mounted.rerender(renderLightbox(makeBaseProps(tlLb.ctrl, [], EN)));
      const placeholder = queryRequired<HTMLElement>(shadow, ".kc-lb-placeholder");
      expect(placeholder.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:loading");
      expect(placeholder.querySelector("ha-icon")?.classList.contains("kc-lb-spin")).toBe(true);
      expect(placeholder.textContent).toContain("Building timelapse…");

      mounted.rerender(renderLightbox(makeBaseProps(tlLb.ctrl, [], DE)));
      expect(shadow.querySelector(".kc-lb-placeholder")?.textContent).toContain(
        "Zeitraffer wird erstellt…",
      );
      assertPanelMarkupHygiene(shadow);
    } finally {
      mounted.cleanup();
    }
  });
});
