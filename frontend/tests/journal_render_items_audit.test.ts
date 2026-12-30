import { nothing, render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import type { JournalComposerController } from "../src/cards/journal/composer_controller.ts";
import {
  createDefaultComposerDraft,
  type EntryEditDraft,
  PHOTO_PICKER_PAGE_SIZE,
} from "../src/cards/journal/formatters.ts";
import type { JournalLightboxController } from "../src/cards/journal/lightbox_controller.ts";
import {
  renderPhaseGroupHeader,
  renderTimelineItem,
  type TimelineRowContext,
} from "../src/cards/journal/render_items.ts";
import type { TimelinePhaseGroup } from "../src/cards/journal/timeline.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../src/generated/i18n/journal_card.ts";
import type {
  JournalMediaItem,
  JournalPayload,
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

interface MockComposerStub {
  editingEntry: EntryEditDraft | null;
  confirmDeleteEntryId: string | null;
  submitting: boolean;
  updatingEntry: boolean;
  saveEntryEdit: ReturnType<typeof vi.fn>;
  updateEditingEntry: ReturnType<typeof vi.fn>;
  toggleDraftTag: ReturnType<typeof vi.fn>;
  commitDraftCustomTag: ReturnType<typeof vi.fn>;
  toggleDraftPhoto: ReturnType<typeof vi.fn>;
  toggleEditMediaTimelapse: ReturnType<typeof vi.fn>;
  cancelEditEntry: ReturnType<typeof vi.fn>;
  cancelConfirmDeleteEntry: ReturnType<typeof vi.fn>;
  deleteEntry: ReturnType<typeof vi.fn>;
  patchEntry: ReturnType<typeof vi.fn>;
  startEditEntry: ReturnType<typeof vi.fn>;
  toggleConfirmDeleteEntry: ReturnType<typeof vi.fn>;
}

interface MockLightboxStub {
  openPhotoUrl: ReturnType<typeof vi.fn>;
}

function makeEditDraft(overrides: Partial<EntryEditDraft> = {}): EntryEditDraft {
  return {
    ...createDefaultComposerDraft(),
    entryId: "e-1",
    initialTimestampLocal: "2026-06-14T12:00",
    hadTrichomeReading: false,
    hadCuttingsCount: false,
    mediaTimelapseExclusions: {},
    title: "",
    content: "Existing note",
    timestampLocal: "2026-06-14T12:00",
    ...overrides,
  };
}

function makeComposerStub(overrides: Partial<MockComposerStub> = {}): MockComposerStub {
  return {
    editingEntry: null,
    confirmDeleteEntryId: null,
    submitting: false,
    updatingEntry: false,
    saveEntryEdit: vi.fn(),
    updateEditingEntry: vi.fn(),
    toggleDraftTag: vi.fn(),
    commitDraftCustomTag: vi.fn(),
    toggleDraftPhoto: vi.fn(),
    toggleEditMediaTimelapse: vi.fn(),
    cancelEditEntry: vi.fn(),
    cancelConfirmDeleteEntry: vi.fn(),
    deleteEntry: vi.fn(),
    patchEntry: vi.fn(),
    startEditEntry: vi.fn(),
    toggleConfirmDeleteEntry: vi.fn(),
    ...overrides,
  };
}

function makeLightboxStub(): MockLightboxStub {
  return {
    openPhotoUrl: vi.fn(),
  };
}

function makeContext(
  overrides: Partial<
    Omit<TimelineRowContext, "composer" | "lightbox"> & {
      composer: MockComposerStub;
      lightbox: MockLightboxStub;
    }
  > = {},
): {
  ctx: TimelineRowContext;
  composer: MockComposerStub;
  lightbox: MockLightboxStub;
  onToggleContent: ReturnType<typeof vi.fn>;
  onToggleEntryMenu: ReturnType<typeof vi.fn>;
  onCloseEntryMenu: ReturnType<typeof vi.fn>;
  onMenuKeyDown: ReturnType<typeof vi.fn>;
  onImageError: ReturnType<typeof vi.fn>;
} {
  const composer = overrides.composer ?? makeComposerStub();
  const lightbox = overrides.lightbox ?? makeLightboxStub();
  const onToggleContent = vi.fn();
  const onToggleEntryMenu = vi.fn();
  const onCloseEntryMenu = vi.fn();
  const onMenuKeyDown = vi.fn();
  const onImageError = vi.fn();
  const ctx: TimelineRowContext = {
    payload: overrides.payload ?? makeJournalPayload(),
    lang: overrides.lang ?? "en",
    labels: overrides.labels ?? EN,
    mediaUrls: overrides.mediaUrls ?? {},
    isMediaFailed: overrides.isMediaFailed,
    showCameraLabel: overrides.showCameraLabel ?? false,
    composer: composer as unknown as JournalComposerController,
    lightbox: lightbox as unknown as JournalLightboxController,
    openMenuEntryId: overrides.openMenuEntryId ?? null,
    highlightedEntryKey: overrides.highlightedEntryKey ?? null,
    expandedContentIds: overrides.expandedContentIds ?? new Set<string>(),
    onToggleContent: overrides.onToggleContent ?? onToggleContent,
    onToggleEntryMenu: overrides.onToggleEntryMenu ?? onToggleEntryMenu,
    onCloseEntryMenu: overrides.onCloseEntryMenu ?? onCloseEntryMenu,
    onMenuKeyDown: overrides.onMenuKeyDown ?? onMenuKeyDown,
    onImageError: overrides.onImageError ?? onImageError,
  };
  return {
    ctx,
    composer,
    lightbox,
    onToggleContent,
    onToggleEntryMenu,
    onCloseEntryMenu,
    onMenuKeyDown,
    onImageError,
  };
}

function makePhaseGroup(overrides: Partial<TimelinePhaseGroup> = {}): TimelinePhaseGroup {
  return {
    key: "grp-1",
    phase: "early_veg",
    phaseLabel: "Early Veg",
    color: "#22c55e",
    durationDays: 14,
    isOngoing: true,
    dateRange: "Jun 01 – ongoing",
    headerEntry: null,
    items: [],
    ...overrides,
  };
}

function makeItem(overrides: Partial<JournalTimelineItem> = {}): JournalTimelineItem {
  return makeJournalTimelineItem({
    id: "journal-e-1",
    entry_id: "e-1",
    timestamp_utc: "2026-06-14T12:00:00+00:00",
    run_day: 14,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 8,
    tags: ["training"],
    tag_labels: ["Training"],
    primary_tag: "training",
    primary_icon: "mdi:content-cut",
    title: null,
    content: "Topped above 4th node",
    starred: false,
    media: [],
    ...overrides,
  });
}

function makeSnap(overrides: Partial<JournalSnapshotItem> = {}): JournalSnapshotItem {
  return makeJournalSnapshotItem({
    entry_id: "e-1",
    file_path: "snapshots/main_tent/run_002/day014.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
    source: "camera",
    run_day: 14,
    camera_label: "Top View",
    ...overrides,
  });
}

function mountTemplate(tpl: TemplateResult | typeof nothing): {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  rerender: (next: TemplateResult | typeof nothing) => void;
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

function assertValidButtonsAndIcons(root: ShadowRoot): void {
  for (const btn of root.querySelectorAll("button")) {
    const typeAttr = btn.getAttribute("type");
    expect(typeAttr === "button" || typeAttr === "submit").toBe(true);
    expect(btn.querySelector("div")).toBeNull();
    expect(btn.querySelector("button")).toBeNull();
    if (btn.hasAttribute("title")) {
      expect((btn.getAttribute("title") ?? "").trim().length).toBeGreaterThan(0);
    }
    if (btn.hasAttribute("aria-label")) {
      expect((btn.getAttribute("aria-label") ?? "").trim().length).toBeGreaterThan(0);
    }
  }
  for (const icon of root.querySelectorAll("ha-icon")) {
    const isSemanticImg = icon.getAttribute("role") === "img";
    if (!isSemanticImg) {
      expect(icon.getAttribute("aria-hidden")).toBe("true");
    }
  }
}

describe("renderPhaseGroupHeader", () => {
  it("returns nothing when both phaseLabel and headerEntry are absent or blank", () => {
    const { ctx } = makeContext();
    expect(renderPhaseGroupHeader(makePhaseGroup({ phaseLabel: "", headerEntry: null }), ctx)).toBe(
      nothing,
    );
    expect(
      renderPhaseGroupHeader(makePhaseGroup({ phaseLabel: "   ", headerEntry: null }), ctx),
    ).toBe(nothing);
  });

  it("renders standalone headers with sanitized CSS colors, finite durations, and trimmed metadata", () => {
    const { ctx } = makeContext();
    const cases: Array<{ color: string; expected: string }> = [
      { color: "#10b981", expected: "#10b981" },
      { color: "rgb(16, 185, 129)", expected: "rgb(16, 185, 129)" },
      { color: "var(--kc-phase-veg, #10b981)", expected: "var(--kc-phase-veg, #10b981)" },
      { color: "#10b981; position: fixed; inset: 0", expected: "#64748b" },
      { color: "url(javascript:alert(1))", expected: "#64748b" },
      { color: null as unknown as string, expected: "#64748b" },
    ];

    const mounted = mountTemplate(nothing);
    try {
      for (const c of cases) {
        mounted.rerender(
          renderPhaseGroupHeader(
            makePhaseGroup({
              phase: "  seedling  ",
              phaseLabel: "  Seedling  ",
              color: c.color,
              durationDays: 0.4,
              dateRange: "  Jun 01  ",
            }),
            ctx,
          ),
        );
        const head = mounted.shadow.querySelector<HTMLElement>(".jr-phase-head")!;
        expect(head.getAttribute("data-phase-group")).toBe("seedling");
        const dot = head.querySelector<HTMLElement>(".jr-phase-dot")!;
        expect(dot.getAttribute("style")).toBe(`--phase-color: ${c.expected}`);
        expect(head.querySelector(".jr-phase-title")?.textContent).toBe("Seedling");
        expect(head.querySelector(".jr-phase-meta")?.textContent).toBe("· 1 d · Jun 01");
      }

      // Non-finite, zero, and negative durationDays are omitted; blank days_unit omits trailing space.
      for (const badDays of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5, null]) {
        mounted.rerender(
          renderPhaseGroupHeader(
            makePhaseGroup({
              phase: "   ",
              phaseLabel: "Early Veg",
              durationDays: badDays,
              dateRange: "   ",
            }),
            ctx,
          ),
        );
        const head = mounted.shadow.querySelector<HTMLElement>(".jr-phase-head")!;
        expect(head.hasAttribute("data-phase-group")).toBe(false);
        expect(head.querySelector(".jr-phase-meta")).toBeNull();
      }

      mounted.rerender(
        renderPhaseGroupHeader(
          makePhaseGroup({
            phaseLabel: "Early Veg",
            durationDays: 9.6,
            dateRange: "",
          }),
          { ...ctx, labels: { ...EN, days_unit: "   " } },
        ),
      );
      expect(mounted.shadow.querySelector(".jr-phase-meta")?.textContent).toBe("· 10");
      assertValidButtonsAndIcons(mounted.shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("renders folded phase_change headers with title fallbacks, star, edit form, delete confirm, and blank-id safety", () => {
    const headerEntry = makeItem({
      entry_id: "phase-1",
      run_day: 8.9,
      tags: ["phase_change"],
      tag_labels: ["Phase Change"],
      title: null,
      content: "  Switched to Veg recipe  ",
      starred: true,
      media: [makeJournalMediaItem()],
    });
    const draft = makeEditDraft({ entryId: "phase-1", content: "Switched to Veg recipe" });
    const { ctx, composer } = makeContext({
      openMenuEntryId: "  phase-1  ",
      highlightedEntryKey: "  phase-1  ",
    });

    const mounted = mountTemplate(
      renderPhaseGroupHeader(
        makePhaseGroup({
          phaseLabel: "",
          headerEntry,
          durationDays: 7,
          dateRange: "Jun 08 – Jun 15",
        }),
        ctx,
      ),
    );
    try {
      const { shadow } = mounted;
      const head = shadow.querySelector<HTMLElement>(".jr-phase-head.is-phase-header")!;
      expect(head.getAttribute("data-entry-id")).toBe("phase-1");
      expect(head.classList.contains("is-menu-open")).toBe(true);
      expect(head.classList.contains("is-highlighted")).toBe(true);
      expect(head.classList.contains("is-editing")).toBe(false);
      // Title falls back to headerEntry.tag_labels[0] when group.phaseLabel is blank.
      expect(head.querySelector(".jr-phase-title")?.textContent).toBe("Phase Change");
      expect(head.querySelector(".jr-phase-note")?.textContent).toBe("· Switched to Veg recipe");

      const star = head.querySelector(".jr-starred-mark")!;
      expect(star.getAttribute("role")).toBe("img");
      expect(star.getAttribute("aria-label")).toBe(EN.filter_starred);
      expect(star.getAttribute("title")).toBe(EN.filter_starred);

      const menuBtn = head.querySelector<HTMLButtonElement>('[data-entry-menu-toggle="phase-1"]')!;
      expect(menuBtn.getAttribute("aria-label")).toBe("Entry actions — Phase Change, Day 8");
      expect(menuBtn.getAttribute("aria-controls")).toBe("jr-entry-menu-phase-1");
      assertValidButtonsAndIcons(shadow);

      // Editing state hides inline note preview and mounts inline editor form.
      composer.editingEntry = draft;
      mounted.rerender(
        renderPhaseGroupHeader(
          makePhaseGroup({
            phaseLabel: "Early Veg",
            headerEntry,
            durationDays: null,
            dateRange: "",
          }),
          ctx,
        ),
      );
      expect(shadow.querySelector(".jr-phase-head")?.classList.contains("is-editing")).toBe(true);
      expect(shadow.querySelector(".jr-phase-note")).toBeNull();
      expect(shadow.querySelector('[data-edit-entry-form="phase-1"]')).not.toBeNull();
      expect(shadow.querySelector(".jr-phase-meta")).toBeNull();

      // Confirm-delete bar uses photo warning when headerEntry carries media, and plain text otherwise.
      composer.editingEntry = null;
      composer.confirmDeleteEntryId = "  phase-1  ";
      composer.updatingEntry = true;
      mounted.rerender(
        renderPhaseGroupHeader(
          makePhaseGroup({
            phaseLabel: "",
            headerEntry: {
              ...headerEntry,
              tags: [],
              tag_labels: [],
              title: null,
              content: "   ",
              run_day: -1,
            },
          }),
          ctx,
        ),
      );
      expect(shadow.querySelector(".jr-phase-title")?.textContent).toBe(EN.tab_timeline);
      expect(shadow.querySelector(".jr-phase-note")).toBeNull();
      const confirmBar = shadow.querySelector<HTMLElement>(
        '[data-confirm-delete-entry="phase-1"]',
      )!;
      expect(confirmBar.getAttribute("aria-busy")).toBe("true");
      expect(confirmBar.textContent).toContain(EN.confirm_delete_entry_with_photos);
      expect(
        shadow.querySelector<HTMLButtonElement>('[data-confirm-entry-yes="phase-1"]')?.disabled,
      ).toBe(true);
      expect(
        shadow
          .querySelector<HTMLButtonElement>('[data-confirm-entry-yes="phase-1"]')
          ?.getAttribute("aria-busy"),
      ).toBe("true");

      // Media-free header entry uses non-photo delete confirmation text and wires cancel/yes actions.
      composer.updatingEntry = false;
      mounted.rerender(
        renderPhaseGroupHeader(
          makePhaseGroup({
            phaseLabel: "Early Veg",
            headerEntry: {
              ...headerEntry,
              starred: false,
              media: undefined as unknown as JournalMediaItem[],
            },
          }),
          ctx,
        ),
      );
      expect(shadow.querySelector('[data-confirm-delete-entry="phase-1"]')?.textContent).toContain(
        EN.confirm_delete_entry,
      );
      shadow.querySelector<HTMLButtonElement>('[data-confirm-entry-cancel="phase-1"]')!.click();
      expect(composer.cancelConfirmDeleteEntry).toHaveBeenCalledTimes(1);
      shadow.querySelector<HTMLButtonElement>('[data-confirm-entry-yes="phase-1"]')!.click();
      expect(composer.deleteEntry).toHaveBeenCalledWith("phase-1");

      // Blank entry_id never matches blank menu/confirm/edit state and omits the row action menu.
      composer.confirmDeleteEntryId = "";
      composer.editingEntry = makeEditDraft({ entryId: "" });
      mounted.rerender(
        renderPhaseGroupHeader(
          makePhaseGroup({
            phaseLabel: "Early Veg",
            headerEntry: { ...headerEntry, entry_id: "   " },
          }),
          { ...ctx, openMenuEntryId: "", highlightedEntryKey: "" },
        ),
      );
      const blankHead = shadow.querySelector<HTMLElement>(".jr-phase-head")!;
      expect(blankHead.hasAttribute("data-entry-id")).toBe(false);
      expect(blankHead.classList.contains("is-editing")).toBe(false);
      expect(blankHead.classList.contains("is-menu-open")).toBe(false);
      expect(blankHead.classList.contains("is-highlighted")).toBe(false);
      expect(shadow.querySelector("[data-entry-menu-toggle]")).toBeNull();
      expect(shadow.querySelector("[data-edit-entry-form]")).toBeNull();
      expect(shadow.querySelector("[data-confirm-delete-entry]")).toBeNull();
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderTimelineItem metadata, tags, icons, run days, and climate guards", () => {
  it("normalizes tags, prototype-safe icons/colors, camera pills, timelapse exclusion, and finite climate values", () => {
    const item = makeItem({
      entry_id: "e-meta",
      tags: ["  watering_feeding  ", "   ", "pheno-1", "custom-two"],
      tag_labels: ["Watering / Feeding", "", "   "],
      primary_tag: "",
      primary_icon: "javascript:alert(1)",
      starred: true,
      run_day: 0,
      phase_label: "  Early Veg  ",
      content: "Line 1\n\nLine 2",
      canopy_temp_c: 24.5,
      canopy_rh_pct: Number.NaN,
      leaf_vpd_kpa: Number.POSITIVE_INFINITY,
      media: [
        makeJournalMediaItem({
          source: "camera",
          camera_label: "  Top View  ",
          exclude_from_timelapse: true,
          image_url: null,
        }),
        makeJournalMediaItem({
          source: "camera",
          camera_label: "Top View",
          exclude_from_timelapse: false,
          image_url: "   ",
        }),
        makeJournalMediaItem({
          source: "upload",
          camera_label: "  Side Cam  ",
          exclude_from_timelapse: true,
          image_url: null,
        }),
        makeJournalMediaItem({
          source: "camera",
          camera_label: "   ",
          exclude_from_timelapse: false,
          image_url: null,
        }),
      ],
    });
    const { ctx } = makeContext({ showCameraLabel: true, lang: "de", labels: DE });
    const mounted = mountTemplate(renderTimelineItem(item, ctx));
    try {
      const { shadow } = mounted;
      const row = shadow.querySelector<HTMLElement>('[data-entry-id="e-meta"]')!;
      // primary_tag fell back to tags[0] ("watering_feeding") -> water blue accent & watering-can icon.
      expect(row.getAttribute("style")).toBe("--item-accent: #039be5");
      expect(row.querySelector(".jr-item-icon ha-icon")?.getAttribute("icon")).toBe(
        "mdi:watering-can-outline",
      );
      expect(row.querySelector(".jr-item-icon ha-icon")?.getAttribute("aria-hidden")).toBe("true");
      expect(row.querySelector(".jr-item-title")?.textContent).toBe("Watering / Feeding");

      // Extra tags skip blank entries and fall back missing/blank tag_labels to tag id.
      const extraTags = Array.from(row.querySelectorAll<HTMLElement>(".jr-extra-tag-pill"));
      expect(extraTags.map((el) => el.getAttribute("data-entry-tag"))).toEqual([
        "pheno-1",
        "custom-two",
      ]);
      expect(extraTags.map((el) => el.textContent)).toEqual(["pheno-1", "custom-two"]);

      // Camera labels trim, deduplicate, and skip blanks.
      const camPills = Array.from(row.querySelectorAll<HTMLElement>(".jr-cam-pill"));
      expect(camPills.map((el) => el.textContent)).toEqual(["Top View", "Side Cam"]);

      // Excluded icon renders for camera media and keeps role="img".
      const exclIcon = row.querySelector(".jr-inline-excluded")!;
      expect(exclIcon.getAttribute("role")).toBe("img");
      expect(exclIcon.getAttribute("aria-label")).toBe(DE.excluded_from_timelapse_badge);

      // Finite temp renders in German format while NaN RH and Infinity VPD are excluded.
      expect(row.querySelector(".jr-item-climate")?.textContent).toBe("24,5\u00a0°C");
      // run_day === 0 is valid and formatted with German day prefix.
      expect(row.querySelector(".jr-item-when")?.textContent).toContain("Tag 0");
      // Content renders directly inline as Markdown without clamping for short entries.
      const contentEl = row.querySelector<HTMLElement>('[data-entry-content="e-meta"]')!;
      expect(contentEl.classList.contains("jr-item-content")).toBe(true);
      expect(contentEl.classList.contains("is-clamped")).toBe(false);
      expect(contentEl.textContent).toContain("Line 1");
      expect(contentEl.textContent).toContain("Line 2");
      expect(row.querySelector("[data-toggle-content]")).toBeNull();
      // All media had null/blank image_url -> no thumbnail strip.
      expect(row.querySelector(".jr-inline-photo")).toBeNull();
      assertValidButtonsAndIcons(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("handles prototype tag keys, valid explicit icons, upload-only exclusions, and fallback titles without duplicates", () => {
    const { ctx } = makeContext({ showCameraLabel: false });
    const mounted = mountTemplate(nothing);
    try {
      // 1) Prototype key primary_tag + valid hass: icon + upload-only exclude_from_timelapse + non-finite climate.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "e-proto",
            tags: [],
            tag_labels: [],
            primary_tag: "toString",
            primary_icon: "hass:leaf",
            run_day: 12,
            phase_label: "Early Veg",
            title: null,
            content: "   ",
            timestamp_utc: "",
            canopy_temp_c: Number.NaN,
            canopy_rh_pct: Number.NEGATIVE_INFINITY,
            leaf_vpd_kpa: Number.NaN,
            media: [
              makeJournalMediaItem({
                source: "upload",
                exclude_from_timelapse: true,
                image_url: null,
              }),
            ],
          }),
          ctx,
        ),
      );
      const row1 = mounted.shadow.querySelector<HTMLElement>('[data-entry-id="e-proto"]')!;
      // Unknown tag with media uses media accent color #00acc1; valid hass: icon is accepted.
      expect(row1.getAttribute("style")).toBe("--item-accent: #00acc1");
      expect(row1.querySelector(".jr-item-icon ha-icon")?.getAttribute("icon")).toBe("hass:leaf");
      expect(row1.querySelector(".jr-inline-excluded")).toBeNull();
      expect(row1.querySelector(".jr-item-content")).toBeNull();
      expect(row1.querySelector(".jr-item-climate")).toBeNull();
      expect(row1.querySelector(".jr-item-when")).toBeNull();
      // Context does not duplicate "Day 12, Day 12".
      expect(
        row1.querySelector('[data-entry-menu-toggle="e-proto"]')?.getAttribute("aria-label"),
      ).toBe("Entry actions — Day 12, Early Veg");

      // 2) Non-finite run_day falls back to phase_label without duplicating it in context.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "e-nan-day",
            tags: undefined as unknown as string[],
            tag_labels: undefined as unknown as string[],
            media: undefined as unknown as JournalMediaItem[],
            primary_tag: "__proto__",
            primary_icon: "   ",
            run_day: Number.NaN,
            phase_label: "Late Flower",
            timestamp_utc: "",
          }),
          ctx,
        ),
      );
      const row2 = mounted.shadow.querySelector<HTMLElement>('[data-entry-id="e-nan-day"]')!;
      expect(row2.getAttribute("style")).toBe("--item-accent: #607d8b");
      expect(row2.querySelector(".jr-item-icon ha-icon")?.getAttribute("icon")).toBe(
        "mdi:tag-outline",
      );
      expect(row2.querySelector(".jr-item-title")?.textContent).toBe("Late Flower");
      expect(
        row2.querySelector('[data-entry-menu-toggle="e-nan-day"]')?.getAttribute("aria-label"),
      ).toBe("Entry actions — Late Flower");

      // 3) Invalid run_day + blank phase_label falls back to tab_timeline; blank day_prefix renders bare integer.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "e-bare-fallback",
            tags: [],
            tag_labels: [],
            run_day: Number.POSITIVE_INFINITY,
            phase_label: "   ",
          }),
          ctx,
        ),
      );
      expect(mounted.shadow.querySelector(".jr-item-title")?.textContent).toBe(EN.tab_timeline);

      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "e-no-prefix",
            tags: [],
            tag_labels: [],
            run_day: 7,
            phase_label: "",
          }),
          { ...ctx, labels: { ...EN, day_prefix: "   " } },
        ),
      );
      expect(mounted.shadow.querySelector(".jr-item-title")?.textContent).toBe("7");

      // 4) Tag label matching phase_label avoids duplicating phase_label in entryContext.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "e-same-phase",
            tags: ["early_veg"],
            tag_labels: ["Early Veg"],
            run_day: 5,
            phase_label: "Early Veg",
          }),
          ctx,
        ),
      );
      expect(
        mounted.shadow
          .querySelector('[data-entry-menu-toggle="e-same-phase"]')
          ?.getAttribute("aria-label"),
      ).toBe("Entry actions — Early Veg, Day 5");
      assertValidButtonsAndIcons(mounted.shadow);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderTimelineItem trichome readout, body disclosure, and AI provenance", () => {
  it("validates trichome percentages strictly and normalizes valid readings without NaN or -0", () => {
    const { ctx } = makeContext();
    const mounted = mountTemplate(nothing);
    try {
      // Valid split with -0 and fractional rounding.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "tri-ok",
            trichome_reading: { clear_pct: -0, cloudy_pct: 74.6, amber_pct: 25.4 },
          }),
          ctx,
        ),
      );
      const readout = mounted.shadow.querySelector('[data-trichome-reading="tri-ok"]')!;
      expect(readout.querySelector(".jr-trichome-summary")?.textContent).toBe(
        "0% clear · 75% cloudy · 25% amber",
      );
      expect(readout.querySelectorAll(".kc-tri-seg")).toHaveLength(2);

      // Blank entry_id omits data-trichome-reading while still rendering valid readout.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "",
            trichome_reading: { clear_pct: 10, cloudy_pct: 80, amber_pct: 10 },
          }),
          ctx,
        ),
      );
      const blankTri = mounted.shadow.querySelector(".jr-trichome-readout")!;
      expect(blankTri.hasAttribute("data-trichome-reading")).toBe(false);

      // Corrupted, non-finite, negative, over-100, non-object, or all-zero readings are omitted.
      const invalidReadings = [
        null,
        undefined,
        "bad" as unknown as JournalTimelineItem["trichome_reading"],
        { clear_pct: Number.NaN, cloudy_pct: 50, amber_pct: 50 },
        { clear_pct: 10, cloudy_pct: Number.POSITIVE_INFINITY, amber_pct: 10 },
        { clear_pct: 10, cloudy_pct: 80, amber_pct: Number.NEGATIVE_INFINITY },
        { clear_pct: -1, cloudy_pct: 80, amber_pct: 21 },
        { clear_pct: 10, cloudy_pct: 105, amber_pct: 0 },
        { clear_pct: 0, cloudy_pct: 0, amber_pct: 0 },
        { clear_pct: "10" as unknown as number, cloudy_pct: 80, amber_pct: 10 },
      ];
      for (const reading of invalidReadings) {
        mounted.rerender(
          renderTimelineItem(makeItem({ entry_id: "tri-bad", trichome_reading: reading }), ctx),
        );
        expect(mounted.shadow.querySelector(".jr-trichome-readout")).toBeNull();
      }
    } finally {
      mounted.cleanup();
    }
  });

  it("renders explicit titles with all tag pills, inline Markdown, WCAG 2.5.3 long-content disclosure, and clean AI provenance", () => {
    const onToggleContent = vi.fn();
    const longAiMarkdown = [
      "### Findings",
      "- **VPD:** 1.2 kPa",
      "- **Canopy:** Even light spread across top colas",
      "- **Airflow:** Steady gentle leaf rustle",
      "- **Moisture:** Healthy dryback cadence",
      "- **Next step:** Hold target band for 48 hours",
      "<script>window.__xss=1</script>",
      "[bad](javascript:alert(1))",
    ].join("\n");
    const aiItem = makeItem({
      entry_id: "ai 1%x",
      tags: ["ai_check"],
      tag_labels: ["AI Grow Check"],
      primary_tag: "ai_check",
      primary_icon: "mdi:creation",
      title: "Leaf Tip VPD Check",
      content: longAiMarkdown,
      ai_metadata: {
        source: "ai",
        ai_task_entity: "  ai_task.local_ollama  ",
        focus: "  Check leaf tips  ",
        included_sections: ["  live_climate  ", "", "   ", null as unknown as string, "hardware"],
        language: "  en  ",
        camera_attached: true,
        turn_count: 3.9,
      },
    });
    const { ctx } = makeContext({ onToggleContent });
    const mounted = mountTemplate(renderTimelineItem(aiItem, ctx));
    try {
      const { shadow } = mounted;
      const row = shadow.querySelector<HTMLElement>('[data-entry-id="ai 1%x"]')!;
      expect(row.classList.contains("is-ai-check")).toBe(true);
      expect(row.getAttribute("data-ai-entry")).toBe("true");
      expect(row.querySelector('[data-ai-badge="true"]')?.textContent).toContain(
        EN.ai_generated_badge,
      );
      // Explicit title becomes the headline AND all tags stay visible as compact chips.
      expect(row.querySelector(".jr-item-title")?.textContent).toBe("Leaf Tip VPD Check");
      expect(
        Array.from(row.querySelectorAll<HTMLElement>(".jr-extra-tag-pill")).map((el) =>
          el.getAttribute("data-entry-tag"),
        ),
      ).toEqual(["ai_check"]);

      // Long content is rendered directly inline, clamped by default, and sanitized against XSS.
      const contentEl = row.querySelector<HTMLElement>('[data-entry-content="ai 1%x"]')!;
      expect(contentEl.id).toBe("jr-item-content-ai%201%25x");
      expect(contentEl.classList.contains("is-clamped")).toBe(true);
      expect(contentEl.querySelector("script")).toBeNull();
      expect(contentEl.querySelector('a[href^="javascript:"]')).toBeNull();
      expect(contentEl.querySelector("strong")?.textContent).toBe("VPD:");

      // Collapsed long-content toggle: aria-expanded="false", aria-controls points to content id, visible label starts aria-label.
      const toggleBtn = row.querySelector<HTMLButtonElement>('[data-toggle-content="ai 1%x"]')!;
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
      expect(toggleBtn.getAttribute("aria-controls")).toBe("jr-item-content-ai%201%25x");
      expect(toggleBtn.getAttribute("aria-label")).toBe(
        "Show more — Leaf Tip VPD Check, Day 14, Early Veg",
      );
      expect(toggleBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:chevron-down");
      toggleBtn.click();
      expect(onToggleContent).toHaveBeenCalledWith("ai 1%x");

      // Expanded long content removes .is-clamped and flips label/icon to "Show less".
      mounted.rerender(
        renderTimelineItem(aiItem, { ...ctx, expandedContentIds: new Set(["ai 1%x"]) }),
      );
      const openBtn = shadow.querySelector<HTMLButtonElement>('[data-toggle-content="ai 1%x"]')!;
      const openContentEl = shadow.querySelector<HTMLElement>('[data-entry-content="ai 1%x"]')!;
      expect(openContentEl.classList.contains("is-clamped")).toBe(false);
      expect(openBtn.getAttribute("aria-expanded")).toBe("true");
      expect(openBtn.getAttribute("aria-controls")).toBe("jr-item-content-ai%201%25x");
      expect(openBtn.getAttribute("aria-label")).toBe(
        "Show less — Leaf Tip VPD Check, Day 14, Early Veg",
      );
      expect(openBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:chevron-up");

      // AI provenance renders trimmed fields, RTL-safe dir="ltr" on <code>, and truncated turn_count.
      const prov = shadow.querySelector('[data-ai-provenance="ai 1%x"]')!;
      expect(prov.querySelector("code")?.getAttribute("dir")).toBe("ltr");
      expect(prov.querySelector("code")?.textContent).toBe("ai_task.local_ollama");
      expect(prov.textContent).toContain("Check leaf tips");
      expect(prov.textContent).toContain("live_climate, hardware");
      expect(prov.textContent).toContain("en");
      expect(prov.textContent).toContain(EN.ai_prov_camera_yes);
      expect(prov.querySelector("dd.kc-tabular")?.textContent).toBe("3");
      assertValidButtonsAndIcons(shadow);

      // Empty/blank provenance fields and invalid turn_counts suppress the empty <details> drawer while keeping the AI badge.
      for (const emptyMeta of [
        { source: "ai" as const },
        {
          source: "ai" as const,
          ai_task_entity: "   ",
          focus: "  ",
          included_sections: ["", "   "],
          language: "",
          camera_attached: false,
          turn_count: Number.POSITIVE_INFINITY,
        },
        {
          source: "ai" as const,
          turn_count: Number.NaN,
        },
        {
          source: "ai" as const,
          turn_count: 1.9,
        },
      ]) {
        mounted.rerender(
          renderTimelineItem(
            makeItem({ entry_id: "ai-empty", content: "   ", ai_metadata: emptyMeta }),
            ctx,
          ),
        );
        expect(shadow.querySelector('[data-ai-badge="true"]')).not.toBeNull();
        expect(shadow.querySelector(".jr-ai-provenance")).toBeNull();
        expect(shadow.querySelector(".jr-item-content-wrap")).toBeNull();
      }

      // Partial provenance with only ai_task_entity omits absent focus/sections/language/camera/turns cleanly.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "ai-model-only",
            ai_metadata: { source: "ai", ai_task_entity: "ai_task.only_model" },
          }),
          ctx,
        ),
      );
      const modelOnlyProv = shadow.querySelector('[data-ai-provenance="ai-model-only"]')!;
      expect(modelOnlyProv.querySelectorAll("dt")).toHaveLength(1);
      expect(modelOnlyProv.querySelector("code")?.textContent).toBe("ai_task.only_model");

      // Partial provenance with blank entry_id omits data-ai-provenance; blank entry_id disables long-content toggle.
      const longFallback = "1\n2\n3\n4\n5\n6\n7";
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "",
            content: longFallback,
            ai_metadata: { source: "ai", focus: "VPD check" },
          }),
          { ...ctx, labels: { ...EN, content_show_more: "" } },
        ),
      );
      const disabledToggle = shadow.querySelector<HTMLButtonElement>(".jr-content-toggle")!;
      expect(disabledToggle.disabled).toBe(true);
      expect(disabledToggle.hasAttribute("data-toggle-content")).toBe(false);
      // When action label is blank, contextual label falls back cleanly to context without leading dash.
      expect(disabledToggle.getAttribute("aria-label")).toBe("Training, Day 14, Early Veg");
      expect(shadow.querySelector(".jr-ai-provenance")?.hasAttribute("data-ai-provenance")).toBe(
        false,
      );

      // When both action label and context are empty, aria-label is omitted cleanly.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: "e-empty-ctx",
            tags: [],
            tag_labels: [],
            run_day: -1,
            phase_label: "",
            content: longFallback,
          }),
          { ...ctx, labels: { ...EN, tab_timeline: "", content_show_more: "" } },
        ),
      );
      expect(
        shadow
          .querySelector<HTMLButtonElement>('[data-toggle-content="e-empty-ctx"]')
          ?.hasAttribute("aria-label"),
      ).toBe(false);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderTimelineItem inline media strip security, Object.hasOwn, and broken-media a11y", () => {
  it("enforces strict safe URL validation (blob: and safe relative /...), blocks prototype leaks, and exposes broken-media a11y", () => {
    const safeBlobPath = "/api/kraut_control/snapshots/e1/blob.jpg";
    const safeSignedPath = "/api/kraut_control/snapshots/e1/signed.jpg";
    const safeBlobNullPath = "/api/kraut_control/snapshots/e1/blob-null.jpg";
    const safePendingPath = "/api/kraut_control/snapshots/e1/pending.jpg";
    const safeBlankSrcPath = "/api/kraut_control/snapshots/e1/blank-src.jpg";
    const safeNonStringSrcPath = "/api/kraut_control/snapshots/e1/non-string.jpg";
    const safeFailedStalePath = "/api/kraut_control/snapshots/e1/failed-stale.jpg";
    const safeInheritedPath = "/api/kraut_control/snapshots/e1/inherited.jpg";

    const unsafeSrcCases: Array<{ path: string; badSrc: string }> = [
      { path: "/api/kraut_control/snapshots/e1/bad-js.jpg", badSrc: "javascript:alert(1)" },
      {
        path: "/api/kraut_control/snapshots/e1/bad-data-png.jpg",
        badSrc: "data:image/png;base64,iVBORw0KGgo=",
      },
      {
        path: "/api/kraut_control/snapshots/e1/bad-data-svg.jpg",
        badSrc: "data:image/svg+xml,<svg/>",
      },
      {
        path: "/api/kraut_control/snapshots/e1/bad-https.jpg",
        badSrc: "https://evil.example/tracker.jpg",
      },
      {
        path: "/api/kraut_control/snapshots/e1/bad-http.jpg",
        badSrc: "http://evil.example/tracker.jpg",
      },
      { path: "/api/kraut_control/snapshots/e1/bad-proto-rel.jpg", badSrc: "//evil.example/x.jpg" },
      { path: "/api/kraut_control/snapshots/e1/bad-blob-empty.jpg", badSrc: "blob:" },
      {
        path: "/api/kraut_control/snapshots/e1/bad-blob-slashes.jpg",
        badSrc: "blob://evil.example/x",
      },
      {
        path: "/api/kraut_control/snapshots/e1/bad-blob-js.jpg",
        badSrc: "blob:javascript:alert(1)",
      },
      {
        path: "/api/kraut_control/snapshots/e1/bad-blob-data.jpg",
        badSrc: "blob:data:text/html,hi",
      },
      { path: "/api/kraut_control/snapshots/e1/bad-trav.jpg", badSrc: "/api/../secret.jpg" },
      { path: "/api/kraut_control/snapshots/e1/bad-crlf.jpg", badSrc: " /api/ok.jpg\n" },
      { path: "/api/kraut_control/snapshots/e1/bad-rel.jpg", badSrc: "snapshots/rel.jpg" },
    ];

    const unsafeImageUrls: string[] = [
      "javascript:alert(1)",
      "https://evil.example/a.jpg",
      "//evil.example/a.jpg",
      "data:image/png;base64,AAAA",
      "/",
      "/?q=1",
      "/api/../etc/passwd",
      "/api/%2e%2e/secret.jpg",
      "/api/./secret.jpg",
      "/api/foo%2f..%2fbar.jpg",
      "/api/bad%00.jpg",
      "/api/%E0%A4%A.jpg",
      "/api/a\\b.jpg",
      " /api/padded.jpg ",
      "toString",
      "constructor",
      "__proto__",
    ];

    const protoMedia = { [safeInheritedPath]: "blob:https://ha.local/leaked-from-proto" };
    const mediaUrls = Object.create(protoMedia) as Record<string, string>;
    mediaUrls[safeBlobPath] = "blob:https://ha.local/uuid-1";
    mediaUrls[safeSignedPath] = "/api/kraut_control/snapshots/e1/signed.jpg?authSig=tok123";
    mediaUrls[safeBlobNullPath] = "BLOB:null/uuid-2";
    mediaUrls[safeBlankSrcPath] = "   ";
    mediaUrls[safeNonStringSrcPath] = 42 as unknown as string;
    mediaUrls[safeFailedStalePath] = "blob:https://ha.local/stale-blob";
    for (const entry of unsafeSrcCases) {
      mediaUrls[entry.path] = entry.badSrc;
    }

    const allMediaItems: JournalMediaItem[] = [
      safeBlobPath,
      safeSignedPath,
      safeBlobNullPath,
      safePendingPath,
      safeBlankSrcPath,
      safeNonStringSrcPath,
      safeFailedStalePath,
      safeInheritedPath,
      ...unsafeSrcCases.map((c) => c.path),
      ...unsafeImageUrls,
    ].map((url) => makeJournalMediaItem({ image_url: url }));

    const { ctx, lightbox, onImageError } = makeContext({
      mediaUrls,
      isMediaFailed: (p) => p === safeFailedStalePath,
    });
    const item = makeItem({ entry_id: "e-media", media: allMediaItems });
    const mounted = mountTemplate(renderTimelineItem(item, ctx));
    try {
      const { shadow } = mounted;
      const strip = shadow.querySelector<HTMLElement>('[data-multi-photo-strip="true"]')!;
      expect(strip.getAttribute("role")).toBe("group");
      expect(strip.getAttribute("aria-label")).toBe("Photos — Training, Day 14, Early Veg");

      const btns = Array.from(strip.querySelectorAll<HTMLButtonElement>("button.jr-inline-photo"));
      expect(btns).toHaveLength(allMediaItems.length);

      // 0..2: Valid blob: and signed /... URLs render <img alt="" decoding="async"> and wire @error + click.
      for (let i = 0; i <= 2; i += 1) {
        const img = btns[i].querySelector<HTMLImageElement>("img")!;
        expect(img).not.toBeNull();
        expect(img.getAttribute("alt")).toBe("");
        expect(img.getAttribute("decoding")).toBe("async");
        expect(btns[i].disabled).toBe(false);
        expect(btns[i].hasAttribute("aria-busy")).toBe(false);
        expect(btns[i].hasAttribute("data-media-failed")).toBe(false);
        expect(btns[i].hasAttribute("title")).toBe(false);
        expect(btns[i].classList.contains("is-multi")).toBe(true);
      }
      btns[0].querySelector("img")!.dispatchEvent(new Event("error"));
      expect(onImageError).toHaveBeenCalledWith(safeBlobPath);
      btns[1].click();
      expect(lightbox.openPhotoUrl).toHaveBeenCalledWith(item, safeSignedPath);

      // 3..5 + 7 (inherited prototype URL): Pending camera placeholder with aria-busy="true", no <img>.
      for (const idx of [3, 4, 5, 7]) {
        expect(btns[idx].querySelector("img")).toBeNull();
        expect(btns[idx].querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:camera-outline");
        expect(btns[idx].getAttribute("aria-busy")).toBe("true");
        expect(btns[idx].hasAttribute("data-media-failed")).toBe(false);
        expect(btns[idx].disabled).toBe(false);
      }

      // 6: Legitimate path marked failed supersedes stale blob URL, exposes broken-media a11y, and stays clickable for retry.
      const failedBtn = btns[6];
      expect(failedBtn.querySelector("img")).toBeNull();
      expect(failedBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );
      expect(failedBtn.getAttribute("data-media-path")).toBe(safeFailedStalePath);
      expect(failedBtn.getAttribute("data-media-failed")).toBe("true");
      expect(failedBtn.getAttribute("title")).toBe(EN.media_load_error);
      expect(failedBtn.getAttribute("aria-label")).toContain(EN.media_load_error);
      expect(failedBtn.hasAttribute("aria-busy")).toBe(false);
      expect(failedBtn.disabled).toBe(false);
      failedBtn.click();
      expect(lightbox.openPhotoUrl).toHaveBeenCalledWith(item, safeFailedStalePath);

      // 8..(8 + unsafeSrcCases.length - 1): Unsafe mediaUrls values never render <img> and show broken icon.
      const unsafeSrcStart = 8;
      for (let i = 0; i < unsafeSrcCases.length; i += 1) {
        const btn = btns[unsafeSrcStart + i];
        expect(btn.querySelector("img")).toBeNull();
        expect(btn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:image-broken-variant");
        expect(btn.getAttribute("data-media-failed")).toBe("true");
      }

      // Unsafe image_url paths omit data-media-path, render broken icon, are disabled, and ignore forced clicks.
      const unsafePathStart = unsafeSrcStart + unsafeSrcCases.length;
      lightbox.openPhotoUrl.mockClear();
      for (let i = 0; i < unsafeImageUrls.length; i += 1) {
        const btn = btns[unsafePathStart + i];
        expect(btn.hasAttribute("data-media-path")).toBe(false);
        expect(btn.querySelector("img")).toBeNull();
        expect(btn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:image-broken-variant");
        expect(btn.getAttribute("data-media-failed")).toBe("true");
        expect(btn.disabled).toBe(true);
      }
      // Even if disabled attribute is stripped manually, defense-in-depth guard blocks lightbox.openPhotoUrl.
      btns[unsafePathStart].disabled = false;
      btns[unsafePathStart].click();
      expect(lightbox.openPhotoUrl).not.toHaveBeenCalled();

      assertValidButtonsAndIcons(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("renders single-photo thumbnail cleanly and tolerates nullish/non-object mediaUrls and blank labels", () => {
    const path = "/api/kraut_control/snapshots/e1/single.jpg";
    const { ctx, lightbox } = makeContext({
      mediaUrls: null as unknown as Record<string, string>,
      labels: { ...EN, open_photo: "", filter_photos: "", tab_timeline: "" },
    });
    const singleItem = makeItem({
      entry_id: "e-single",
      tags: [],
      tag_labels: [],
      run_day: -1,
      phase_label: "",
      media: [makeJournalMediaItem({ image_url: path })],
    });
    const mounted = mountTemplate(renderTimelineItem(singleItem, ctx));
    try {
      const btn = mounted.shadow.querySelector<HTMLButtonElement>("button.jr-inline-photo")!;
      expect(btn.className).toBe("jr-inline-photo");
      expect(btn.getAttribute("data-media-path")).toBe(path);
      expect(btn.getAttribute("aria-busy")).toBe("true");
      expect(btn.hasAttribute("aria-label")).toBe(false);
      btn.click();
      expect(lightbox.openPhotoUrl).toHaveBeenCalledWith(singleItem, path);

      // Multi-photo strip with blank filter_photos and blank context omits empty aria-label.
      mounted.rerender(
        renderTimelineItem(
          {
            ...singleItem,
            media: [
              makeJournalMediaItem({ image_url: path }),
              makeJournalMediaItem({ image_url: "/api/kraut_control/snapshots/e1/second.jpg" }),
            ],
          },
          ctx,
        ),
      );
      expect(
        mounted.shadow.querySelector('[data-multi-photo-strip="true"]')?.hasAttribute("aria-label"),
      ).toBe(false);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderTimelineItem overflow action menu and delete confirmation bar", () => {
  it("wires aria-controls, encoded IDs, propagation guards, star/edit/delete menu actions, and busy states", () => {
    const entryId = "entry 1%a";
    const item = makeItem({ entry_id: entryId, starred: false });
    const { ctx, composer, onToggleEntryMenu, onCloseEntryMenu, onMenuKeyDown } = makeContext({
      openMenuEntryId: entryId,
    });
    const mounted = mountTemplate(renderTimelineItem(item, ctx));
    try {
      const { shadow } = mounted;
      const parentClick = vi.fn();
      mounted.host.addEventListener("click", parentClick);

      const toggleBtn = shadow.querySelector<HTMLButtonElement>(
        `[data-entry-menu-toggle="${entryId}"]`,
      )!;
      const menu = shadow.querySelector<HTMLElement>(`[data-entry-menu="${entryId}"]`)!;
      expect(toggleBtn.getAttribute("aria-haspopup")).toBe("menu");
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
      expect(toggleBtn.getAttribute("aria-controls")).toBe("jr-entry-menu-entry%201%25a");
      expect(menu.id).toBe("jr-entry-menu-entry%201%25a");
      expect(menu.getAttribute("role")).toBe("menu");

      toggleBtn.click();
      expect(onToggleEntryMenu).toHaveBeenCalledWith(entryId);
      expect(parentClick).not.toHaveBeenCalled();

      menu.click();
      expect(parentClick).not.toHaveBeenCalled();

      const keyEv = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true });
      menu.dispatchEvent(keyEv);
      expect(onMenuKeyDown).toHaveBeenCalledWith(keyEv, entryId);

      // Star action (unstarred -> starred)
      const starBtn = shadow.querySelector<HTMLButtonElement>(`[data-star-entry="${entryId}"]`)!;
      expect(starBtn.getAttribute("role")).toBe("menuitemcheckbox");
      expect(starBtn.getAttribute("aria-checked")).toBe("false");
      starBtn.click();
      expect(onCloseEntryMenu).toHaveBeenCalledWith(false);
      expect(composer.patchEntry).toHaveBeenCalledWith(entryId, { starred: true });

      // Edit action (starts edit)
      const editBtn = shadow.querySelector<HTMLButtonElement>(`[data-edit-entry="${entryId}"]`)!;
      expect(editBtn.getAttribute("aria-expanded")).toBe("false");
      expect(editBtn.hasAttribute("aria-controls")).toBe(false);
      editBtn.click();
      expect(composer.startEditEntry).toHaveBeenCalledWith(item);

      // Delete action (toggles delete confirmation)
      const delBtn = shadow.querySelector<HTMLButtonElement>(`[data-delete-entry="${entryId}"]`)!;
      expect(delBtn.getAttribute("aria-expanded")).toBe("false");
      expect(delBtn.hasAttribute("aria-controls")).toBe(false);
      delBtn.click();
      expect(composer.toggleConfirmDeleteEntry).toHaveBeenCalledWith(entryId);

      // Starred + editing + confirming delete + highlighted + media-carrying confirm text: verify aria-controls & cancelEditEntry toggle.
      composer.editingEntry = makeEditDraft({ entryId });
      composer.confirmDeleteEntryId = entryId;
      mounted.rerender(
        renderTimelineItem(
          { ...item, starred: true, media: [makeJournalMediaItem()] },
          { ...ctx, highlightedEntryKey: `  ${entryId}  ` },
        ),
      );
      expect(
        shadow.querySelector(`[data-entry-id="${entryId}"]`)?.classList.contains("is-highlighted"),
      ).toBe(true);
      expect(
        shadow.querySelector(`[data-confirm-delete-entry="${entryId}"]`)?.textContent,
      ).toContain(EN.confirm_delete_entry_with_photos);
      const starredBtn = shadow.querySelector<HTMLButtonElement>(`[data-star-entry="${entryId}"]`)!;
      expect(starredBtn.classList.contains("is-starred")).toBe(true);
      expect(starredBtn.getAttribute("aria-checked")).toBe("true");
      expect(starredBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:star");
      expect(starredBtn.textContent).toContain(EN.unstar_entry);

      const editOpenBtn = shadow.querySelector<HTMLButtonElement>(
        `[data-edit-entry="${entryId}"]`,
      )!;
      expect(editOpenBtn.getAttribute("aria-expanded")).toBe("true");
      expect(editOpenBtn.getAttribute("aria-controls")).toBe("jr-edit-form-entry%201%25a");
      editOpenBtn.click();
      expect(composer.cancelEditEntry).toHaveBeenCalledWith(true);

      const delOpenBtn = shadow.querySelector<HTMLButtonElement>(
        `[data-delete-entry="${entryId}"]`,
      )!;
      expect(delOpenBtn.getAttribute("aria-expanded")).toBe("true");
      expect(delOpenBtn.getAttribute("aria-controls")).toBe("jr-confirm-del-entry%201%25a");
      expect(shadow.querySelector('[data-confirm-delete-entry="entry 1%a"]')?.id).toBe(
        "jr-confirm-del-entry%201%25a",
      );

      // Blank entry_actions_btn and context omit empty aria-label cleanly.
      mounted.rerender(
        renderTimelineItem(
          makeItem({
            entry_id: entryId,
            tags: [],
            tag_labels: [],
            run_day: -1,
            phase_label: "",
          }),
          {
            ...ctx,
            labels: { ...EN, entry_actions_btn: "", tab_timeline: "" },
          },
        ),
      );
      expect(
        shadow
          .querySelector<HTMLButtonElement>(`[data-entry-menu-toggle="${entryId}"]`)
          ?.hasAttribute("aria-label"),
      ).toBe(false);
      expect(
        shadow
          .querySelector<HTMLElement>(`[data-entry-menu="${entryId}"]`)
          ?.hasAttribute("aria-label"),
      ).toBe(false);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderTimelineItem inline editor and forwarded isMediaFailed", () => {
  it("forwards isMediaFailed and strict safe media URLs to renderPhotoPicker and renderPickedPhotos", () => {
    const okPath = "/api/kraut_control/snapshots/e1/ok.jpg";
    const failedPath = "/api/kraut_control/snapshots/e1/failed.jpg";
    const unsafeSrcPath = "/api/kraut_control/snapshots/e1/unsafe-src.jpg";
    const blankSrcPath = "/api/kraut_control/snapshots/e1/blank-src.jpg";
    const inheritedPath = "/api/kraut_control/snapshots/e1/inherited.jpg";

    const snaps: JournalSnapshotItem[] = [
      makeSnap({ file_path: "snaps/ok.jpg", image_url: okPath, source: "camera" }),
      makeSnap({ file_path: "snaps/failed.jpg", image_url: failedPath, source: "camera" }),
      makeSnap({ file_path: "snaps/unsafe.jpg", image_url: unsafeSrcPath, source: "camera" }),
      makeSnap({ file_path: "snaps/blank.jpg", image_url: blankSrcPath, source: "camera" }),
      makeSnap({ file_path: "snaps/inherited.jpg", image_url: inheritedPath, source: "camera" }),
    ];

    const protoUrls = { [inheritedPath]: "blob:https://ha.local/proto-leak" };
    const mediaUrls = Object.create(protoUrls) as Record<string, string>;
    mediaUrls[okPath] = "blob:https://ha.local/ok-blob";
    // Stale blob URL on a failed path must NOT mask the broken-media icon.
    mediaUrls[failedPath] = "blob:https://ha.local/stale-failed";
    // External https:// and data: URLs are rejected and marked failed in edit sub-renderers too.
    mediaUrls[unsafeSrcPath] = "https://evil.example/ext.jpg";
    mediaUrls[blankSrcPath] = "   ";
    mediaUrls["javascript:alert(1)"] = "blob:https://ha.local/ignored-bad-key";

    const draft = makeEditDraft({
      entryId: "e-edit",
      photoPickerOpen: true,
      snapshotPaths: [
        "snaps/ok.jpg",
        "snaps/failed.jpg",
        "snaps/unsafe.jpg",
        "snaps/blank.jpg",
        "snaps/inherited.jpg",
      ],
      mediaTimelapseExclusions: { "snaps/ok.jpg": false },
    });
    const { ctx, composer } = makeContext({
      payload: makeJournalPayload({ snapshots: snaps }),
      mediaUrls,
      isMediaFailed: (p) => p === failedPath,
    });
    composer.editingEntry = draft;

    const item = makeItem({
      entry_id: "e-edit",
      media: [makeJournalMediaItem({ image_url: okPath })],
    });
    const mounted = mountTemplate(renderTimelineItem(item, ctx));
    try {
      const { shadow } = mounted;
      // Inline media strip hides while editing.
      expect(shadow.querySelector(".jr-inline-photo")).toBeNull();

      // Verify renderPickedPhotos received forwarded isMediaFailed and strict safe mediaUrls.
      const okChip = shadow.querySelector('[data-edit-media-path="snaps/ok.jpg"]')!;
      expect(okChip.querySelector("img")?.getAttribute("src")).toBe(
        "blob:https://ha.local/ok-blob",
      );

      const failedChip = shadow.querySelector('[data-edit-media-path="snaps/failed.jpg"]')!;
      expect(failedChip.querySelector("img")).toBeNull();
      expect(failedChip.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      const unsafeChip = shadow.querySelector('[data-edit-media-path="snaps/unsafe.jpg"]')!;
      expect(unsafeChip.querySelector("img")).toBeNull();
      expect(unsafeChip.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      const blankChip = shadow.querySelector('[data-edit-media-path="snaps/blank.jpg"]')!;
      expect(blankChip.querySelector("img")).toBeNull();
      expect(blankChip.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:image-outline");

      const inheritedChip = shadow.querySelector('[data-edit-media-path="snaps/inherited.jpg"]')!;
      expect(inheritedChip.querySelector("img")).toBeNull();
      expect(inheritedChip.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-outline",
      );

      // Verify renderPhotoPicker reflects the exact same broken vs loaded states.
      const failedTile = shadow.querySelector('[data-edit-pick-snapshot="snaps/failed.jpg"]')!;
      expect(failedTile.querySelector("img")).toBeNull();
      expect(failedTile.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      const unsafeTile = shadow.querySelector('[data-edit-pick-snapshot="snaps/unsafe.jpg"]')!;
      expect(unsafeTile.querySelector("img")).toBeNull();
      expect(unsafeTile.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      // Exercise picked-photo timelapse toggle and remove callbacks.
      shadow
        .querySelector<HTMLButtonElement>('[data-edit-toggle-timelapse="snaps/ok.jpg"]')!
        .click();
      expect(composer.toggleEditMediaTimelapse).toHaveBeenCalledWith("snaps/ok.jpg");
      shadow.querySelector<HTMLButtonElement>('[data-edit-remove-photo="snaps/ok.jpg"]')!.click();
      expect(composer.toggleDraftPhoto).toHaveBeenCalledWith("edit", "snaps/ok.jpg");
      shadow.querySelector<HTMLButtonElement>('[data-edit-pick-snapshot="snaps/ok.jpg"]')!.click();
      expect(composer.toggleDraftPhoto).toHaveBeenCalledWith("edit", "snaps/ok.jpg");
      assertValidButtonsAndIcons(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("exercises all inline edit form inputs, pagination numeric guards, sparse drafts, and busy/disabled states", () => {
    const thirtySnaps = Array.from({ length: 30 }, (_, idx) =>
      makeSnap({
        file_path: `snaps/p${idx + 1}.jpg`,
        image_url: `/api/kraut_control/snapshots/e1/p${idx + 1}.jpg`,
        run_day: idx + 1,
      }),
    );

    const draft = makeEditDraft({
      entryId: "e-full",
      tags: ["note"],
      showMoreTags: true,
      customTagInput: "pheno-a",
      showTrichomes: false,
      hadTrichomeReading: false,
      photoPickerOpen: true,
      photoPickerVisibleCount: Number.NaN,
      snapshotPaths: ["   "],
      title: "Initial title",
      content: "Hello",
      timestampLocal: "2026-06-14T12:00",
    });

    const { ctx, composer } = makeContext({
      payload: makeJournalPayload({ snapshots: thirtySnaps }),
      mediaUrls: null as unknown as Record<string, string>,
    });
    composer.editingEntry = draft;
    const item = makeItem({ entry_id: "e-full" });

    const mounted = mountTemplate(renderTimelineItem(item, ctx));
    try {
      const { shadow } = mounted;
      const form = shadow.querySelector<HTMLFormElement>('[data-edit-entry-form="e-full"]')!;
      expect(form.id).toBe("jr-edit-form-e-full");
      expect(form.hasAttribute("aria-busy")).toBe(false);

      // Title input and always-visible Markdown content textarea update via currentTarget.
      const titleIn = shadow.querySelector<HTMLInputElement>('[data-edit-title="e-full"]')!;
      expect(titleIn.value).toBe("Initial title");
      titleIn.value = "Updated title";
      titleIn.dispatchEvent(new Event("input"));
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({ title: "Updated title" });

      const ta = shadow.querySelector<HTMLTextAreaElement>('[data-edit-content="e-full"]')!;
      expect(ta.value).toBe("Hello");
      ta.value = "Updated content";
      ta.dispatchEvent(new Event("input"));
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({ content: "Updated content" });
      expect(shadow.querySelector('[data-edit-toggle-body="e-full"]')).toBeNull();

      // Tag picker callbacks.
      shadow.querySelector<HTMLButtonElement>('[data-edit-tag="note"]')!.click();
      expect(composer.toggleDraftTag).toHaveBeenCalledWith("edit", "note");
      shadow.querySelector<HTMLButtonElement>('[data-edit-more-tags="e-full"]')!.click();
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({ showMoreTags: false });
      const customTagIn = shadow.querySelector<HTMLInputElement>(
        '[data-edit-custom-tag="e-full"]',
      )!;
      customTagIn.value = "new-tag";
      customTagIn.dispatchEvent(new Event("input"));
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({ customTagInput: "new-tag" });
      shadow.querySelector<HTMLButtonElement>('[data-edit-add-tag="e-full"]')!.click();
      expect(composer.commitDraftCustomTag).toHaveBeenCalledWith("edit");

      // Load more recovers from NaN visibleCount by advancing from PHOTO_PICKER_PAGE_SIZE (24 -> 48).
      shadow.querySelector<HTMLButtonElement>('[data-edit-picker-load-more="e-full"]')!.click();
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({
        photoPickerVisibleCount: PHOTO_PICKER_PAGE_SIZE * 2,
      });

      // Toggle trichomes, photos, datetime-local, cancel, and submit.
      shadow.querySelector<HTMLButtonElement>('[data-edit-toggle-trichomes="e-full"]')!.click();
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({ showTrichomes: true });
      shadow.querySelector<HTMLButtonElement>('[data-edit-toggle-photos="e-full"]')!.click();
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({ photoPickerOpen: false });

      const tsIn = shadow.querySelector<HTMLInputElement>('[data-edit-ts="e-full"]')!;
      tsIn.value = "2026-06-15T09:30";
      tsIn.dispatchEvent(new Event("input"));
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({
        timestampLocal: "2026-06-15T09:30",
      });

      shadow.querySelector<HTMLButtonElement>('.jr-form-btns button[type="button"]')!.click();
      expect(composer.cancelEditEntry).toHaveBeenCalledWith(true);

      form.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(composer.saveEntryEdit).toHaveBeenCalledTimes(1);

      // Collapsed trichomes with invalid draft still disables Save (preserving draft state without hiding errors).
      composer.editingEntry = {
        ...draft,
        showTrichomes: false,
        hadTrichomeReading: true,
        trichomeClear: "10",
        trichomeCloudy: "10",
        trichomeAmber: "10",
        photoPickerVisibleCount: Number.POSITIVE_INFINITY,
      };
      mounted.rerender(renderTimelineItem(item, ctx));
      expect(shadow.querySelectorAll("[data-edit-pick-snapshot]")).toHaveLength(30);
      expect(shadow.querySelector('[data-edit-picker-load-more="e-full"]')).toBeNull();
      expect(
        shadow.querySelector<HTMLButtonElement>('[data-save-entry-edit="e-full"]')?.disabled,
      ).toBe(true);
      expect(shadow.querySelector('[data-edit-tri="clear"]')).toBeNull();

      // Expanding trichomes reveals inputs and lets the toggle collapse them again.
      composer.editingEntry = {
        ...composer.editingEntry,
        showTrichomes: true,
      };
      mounted.rerender(renderTimelineItem(item, ctx));
      const expandedTriToggle = shadow.querySelector<HTMLButtonElement>(
        '[data-edit-toggle-trichomes="e-full"]',
      )!;
      expect(expandedTriToggle.getAttribute("aria-expanded")).toBe("true");
      expect(expandedTriToggle.classList.contains("is-active")).toBe(true);
      expandedTriToggle.click();
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({ showTrichomes: false });

      const clearIn = shadow.querySelector<HTMLInputElement>('[data-edit-tri="clear"]')!;
      clearIn.value = "20";
      clearIn.dispatchEvent(new Event("input"));
      expect(composer.updateEditingEntry).toHaveBeenCalledWith({ trichomeClear: "20" });

      // Submitting state exposes aria-busy on form and save button, spinner class, and saving label.
      composer.submitting = true;
      composer.editingEntry = {
        ...draft,
        photoPickerOpen: false,
        photoPickerVisibleCount: 12.9,
        title: undefined as unknown as string,
        content: "Valid text",
        tags: undefined as unknown as string[],
        snapshotPaths: undefined as unknown as string[],
        timestampLocal: undefined as unknown as string,
      };
      mounted.rerender(
        renderTimelineItem(item, {
          ...ctx,
          payload: {
            ...ctx.payload,
            preset_tags: undefined,
            snapshots: undefined as unknown as JournalPayload["snapshots"],
          },
          labels: { ...EN, title_placeholder: "", content_placeholder: "" },
        }),
      );
      const busyForm = shadow.querySelector<HTMLFormElement>('[data-edit-entry-form="e-full"]')!;
      const saveBtn = shadow.querySelector<HTMLButtonElement>('[data-save-entry-edit="e-full"]')!;
      expect(busyForm.getAttribute("aria-busy")).toBe("true");
      expect(saveBtn.getAttribute("aria-busy")).toBe("true");
      expect(saveBtn.disabled).toBe(true);
      expect(saveBtn.textContent).toContain(EN.saving);
      expect(saveBtn.querySelector("ha-icon")?.classList.contains("jr-spin")).toBe(true);
      expect(saveBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:loading");
      // Missing snapshots hides the pick-photos button; empty placeholders are omitted cleanly.
      expect(shadow.querySelector('[data-edit-toggle-photos="e-full"]')).toBeNull();
      expect(
        shadow
          .querySelector<HTMLTextAreaElement>('[data-edit-content="e-full"]')
          ?.hasAttribute("placeholder"),
      ).toBe(false);

      // Non-string draft.title/content and non-object mediaUrls fall back cleanly and disable Save when no other content.
      composer.submitting = false;
      composer.editingEntry = {
        ...draft,
        title: null as unknown as string,
        content: null as unknown as string,
        snapshotPaths: [],
        tags: ["note"],
      };
      mounted.rerender(
        renderTimelineItem(item, {
          ...ctx,
          mediaUrls: "invalid-media-map" as unknown as Record<string, string>,
        }),
      );
      expect(shadow.querySelector<HTMLTextAreaElement>('[data-edit-content="e-full"]')?.value).toBe(
        "",
      );
      expect(
        shadow.querySelector<HTMLButtonElement>('[data-save-entry-edit="e-full"]')?.disabled,
      ).toBe(true);
      // Editing another entry does not open this row's inline editor.
      composer.editingEntry = makeEditDraft({ entryId: "different-entry" });
      mounted.rerender(renderTimelineItem(item, ctx));
      expect(shadow.querySelector('[data-edit-entry-form="e-full"]')).toBeNull();
      expect(
        shadow.querySelector('[data-entry-id="e-full"]')?.classList.contains("is-editing"),
      ).toBe(false);
      assertValidButtonsAndIcons(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("strips Markdown syntax when phase group header falls back to entry content", () => {
    const { ctx } = makeContext();
    const headerEntry = makeJournalTimelineItem({
      entry_id: "e-phase-md",
      title: "",
      content: "## **Flipped** to [12/12](https://example.com) with `60%` RH\nSecond line details",
    });
    const mounted = mountTemplate(
      renderPhaseGroupHeader(
        {
          key: "early_flower-1",
          phase: "early_flower",
          phaseLabel: "Early Flower",
          color: "#ec4899",
          durationDays: 14,
          dateRange: "Jun 1–14",
          isOngoing: false,
          headerEntry,
          items: [],
        },
        ctx,
      ),
    );
    try {
      const note = mounted.shadow.querySelector(".jr-phase-note")?.textContent?.trim() ?? "";
      expect(note).toBe("· Flipped to 12/12 with 60% RH");
    } finally {
      mounted.cleanup();
    }
  });
});
