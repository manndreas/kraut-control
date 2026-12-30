import { describe, expect, it } from "vitest";
import {
  addTagsToList,
  classifyPhotoRemoval,
  createDefaultComposerDraft,
  entryDraftHasContent,
  formatClimateContext,
  formatJournalTimestamp,
  formatRangeStat,
  formatZipContentsSummary,
  isLongJournalContent,
  type JournalPresetTagId,
  LONG_JOURNAL_CONTENT_CHARS,
  LONG_JOURNAL_CONTENT_LINES,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  normalizeTagInput,
  PHOTO_PICKER_PAGE_SIZE,
  parseOptionalTrichomeDraft,
  partitionPresetTags,
  runDisplayLabel,
  TAG_COLORS,
  tagColor,
  tagIcon,
  toggleTagInList,
} from "../src/cards/journal/formatters.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../src/generated/i18n/journal_card.ts";
import {
  formatClimateContext as sharedFormatClimateContext,
  formatJournalTimestamp as sharedFormatJournalTimestamp,
} from "../src/shared/format.ts";
import { parseOptionalTrichomeDraft as sharedParseOptionalTrichomeDraft } from "../src/shared/trichome.ts";
import type {
  JournalCameraMeta,
  JournalMediaItem,
  JournalRunSummary,
  JournalTagMeta,
  JournalTimelineItem,
} from "../src/types.ts";
import {
  makeJournalMediaItem,
  makeJournalRunSummary,
  makeJournalTimelineItem,
} from "./fixtures/payloads.ts";

const EXPECTED_PRESET_TAG_ICONS: Readonly<Record<JournalPresetTagId, string>> = {
  note: "mdi:note-text-outline",
  watering_feeding: "mdi:watering-can-outline",
  training: "mdi:content-cut",
  defoliation: "mdi:leaf-off",
  transplant: "mdi:pot-outline",
  cuttings: "mdi:sprout",
  ipm: "mdi:shield-bug-outline",
  milestone: "mdi:flag-variant-outline",
  trichome_check: "mdi:magnify",
  ai_check: "mdi:creation",
  snapshot: "mdi:camera-outline",
  phase_change: "mdi:sprout-outline",
};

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

function makeRun(overrides: Partial<JournalRunSummary> = {}): JournalRunSummary {
  return makeJournalRunSummary({
    run_id: "run-001",
    selector: "current",
    status: "active",
    snapshot_count: 0,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
    ...overrides,
  });
}

function makeCamera(overrides: Partial<JournalCameraMeta> = {}): JournalCameraMeta {
  return {
    entity_id: "camera.tent_top",
    label: "Top View",
    snapshot_count: 0,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<JournalTimelineItem> = {}): JournalTimelineItem {
  return makeJournalTimelineItem({
    id: "entry-1",
    entry_id: "entry-1",
    title: null,
    content: "",
    tags: [],
    media: [],
    trichome_reading: null,
    ...overrides,
  });
}

describe("journal/formatters constants, re-exports, and draft factory", () => {
  it("exports backend-aligned bounds and re-exports hardened shared helpers directly", () => {
    expect(MAX_JOURNAL_SNAPSHOT_PATHS).toBe(8);
    expect(MAX_JOURNAL_TAGS).toBe(8);
    expect(PHOTO_PICKER_PAGE_SIZE).toBe(24);
    expect(formatClimateContext).toBe(sharedFormatClimateContext);
    expect(formatJournalTimestamp).toBe(sharedFormatJournalTimestamp);
    expect(parseOptionalTrichomeDraft).toBe(sharedParseOptionalTrichomeDraft);

    expect(formatClimateContext({ canopy_temp_c: -0.04, canopy_rh_pct: Number.NaN }, "de")).toBe(
      "0,0\u00a0°C",
    );
    expect(formatJournalTimestamp("   ", "en")).toBe("");
    expect(parseOptionalTrichomeDraft("-0", "80", "20").valid).toBe(false);
  });

  it("returns fresh, non-aliased default composer drafts on every invocation", () => {
    const first = createDefaultComposerDraft();
    const second = createDefaultComposerDraft();

    expect(first).not.toBe(second);
    expect(first.tags).toEqual(["note"]);
    expect(first.snapshotPaths).toEqual([]);
    expect(first.photoPickerVisibleCount).toBe(PHOTO_PICKER_PAGE_SIZE);

    first.tags.push("training");
    first.snapshotPaths.push("run-1/snap.jpg");
    first.title = "Mutated title";
    first.content = "Mutated draft";

    expect(second.tags).toEqual(["note"]);
    expect(second.snapshotPaths).toEqual([]);
    expect(second.title).toBe("");
    expect(second.content).toBe("");
  });

  it("evaluates entryDraftHasContent across title, content, photo counts, live photo, trichomes, and tags", () => {
    expect(entryDraftHasContent({})).toBe(false);
    expect(
      entryDraftHasContent({
        title: "   \t\n ",
        content: "   ",
        snapshotCount: 0,
        attachLivePhoto: false,
        trichomesProvided: false,
        tags: ["note", "training"],
      }),
    ).toBe(false);
    expect(entryDraftHasContent({ tags: null })).toBe(false);

    // Non-finite, negative, -0, and sub-integer snapshot counts must not count as attached media
    for (const badCount of [
      -5,
      -0,
      0,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(entryDraftHasContent({ snapshotCount: badCount })).toBe(false);
    }

    expect(entryDraftHasContent({ title: "  Fed kraut  " })).toBe(true);
    expect(entryDraftHasContent({ content: "  ## Extended notes  " })).toBe(true);
    expect(entryDraftHasContent({ snapshotCount: 1 })).toBe(true);
    expect(entryDraftHasContent({ attachLivePhoto: true })).toBe(true);
    expect(entryDraftHasContent({ trichomesProvided: true })).toBe(true);
    expect(entryDraftHasContent({ tags: ["phase_change"] })).toBe(true);
    expect(entryDraftHasContent({ tags: ["  PHASE_CHANGE  "] })).toBe(true);

    // Malformed runtime non-string fields never throw
    expect(
      entryDraftHasContent({
        title: 123 as unknown as string,
        content: {} as unknown as string,
        tags: [42 as unknown as string, "note"],
      }),
    ).toBe(false);
  });

  it("classifies long journal content using character (> 400) and line (> 6) thresholds", () => {
    expect(LONG_JOURNAL_CONTENT_CHARS).toBe(400);
    expect(LONG_JOURNAL_CONTENT_LINES).toBe(6);
    expect(isLongJournalContent(null)).toBe(false);
    expect(isLongJournalContent(undefined)).toBe(false);
    expect(isLongJournalContent("   \n\n  ")).toBe(false);
    expect(isLongJournalContent("a".repeat(400))).toBe(false);
    expect(isLongJournalContent(`  ${"a".repeat(400)}  `)).toBe(false);
    expect(isLongJournalContent("a".repeat(401))).toBe(true);
    expect(isLongJournalContent("1\n2\n3\n4\n5\n6")).toBe(false);
    expect(isLongJournalContent("1\r\n2\r\n3\r\n4\r\n5\r\n6")).toBe(false);
    expect(isLongJournalContent("1\n2\n3\n4\n5\n6\n7")).toBe(true);
    expect(isLongJournalContent("1\r2\r3\r4\r5\r6\r7")).toBe(true);
  });
});

describe("journal/formatters tag palette, icons, and preset partitioning", () => {
  it("exposes TAG_COLORS as a null-prototype frozen map covering every backend preset tag", () => {
    expect(Object.getPrototypeOf(TAG_COLORS)).toBeNull();
    expect(Object.isFrozen(TAG_COLORS)).toBe(true);

    const presetIds = Object.keys(EXPECTED_PRESET_TAG_ICONS) as JournalPresetTagId[];
    expect(Object.keys(TAG_COLORS)).toEqual(presetIds);

    for (const id of presetIds) {
      expect(TAG_COLORS[id]).toMatch(/^#[0-9a-f]{6}$/);
      expect(tagColor(id)).toBe(TAG_COLORS[id]);
      expect(tagColor(`  ${id.toUpperCase()}  `)).toBe(TAG_COLORS[id]);
      expect(tagIcon(id)).toBe(EXPECTED_PRESET_TAG_ICONS[id]);
      expect(tagIcon(`  ${id.toUpperCase()}  `)).toBe(EXPECTED_PRESET_TAG_ICONS[id]);
    }

    expect(() => {
      (TAG_COLORS as Record<string, string>).note = "#000000";
    }).toThrow(TypeError);
    expect(() => {
      (TAG_COLORS as Record<string, string>).injected = "#123456";
    }).toThrow(TypeError);
    expect(TAG_COLORS.note).toBe("#607d8b");
  });

  it("blocks prototype-key leaks and malformed inputs in tagIcon and tagColor", () => {
    const colorRecord = TAG_COLORS as Record<string, unknown>;
    for (const key of OBJECT_PROTOTYPE_KEYS) {
      expect(colorRecord[key]).toBeUndefined();
      expect(tagColor(key)).toBe("#607d8b");
      expect(tagColor(key, true)).toBe("#00acc1");
      expect(tagIcon(key)).toBe("mdi:tag-outline");
    }

    expect(tagIcon("note", "  mdi:star-circle  ")).toBe("mdi:star-circle");
    expect(tagIcon("note", "   ")).toBe("mdi:note-text-outline");
    expect(tagIcon(null, "  mdi:leaf  ")).toBe("mdi:leaf");
    expect(tagIcon(undefined, null)).toBe("mdi:tag-outline");
    expect(tagColor("", false)).toBe("#607d8b");
    expect(tagColor("   ", true)).toBe("#00acc1");

    const malformed: readonly unknown[] = [42, true, {}, ["note"], Symbol("note")];
    for (const bad of malformed) {
      expect(tagIcon(bad as string, bad as string)).toBe("mdi:tag-outline");
      expect(tagColor(bad as string, false)).toBe("#607d8b");
      expect(tagColor(bad as string, true)).toBe("#00acc1");
    }
  });

  it("partitions preset tags cleanly with normalized selection matching and zero array aliasing", () => {
    const presets: JournalTagMeta[] = [
      { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      { id: "watering_feeding", label: "Feeding", icon: "mdi:watering-can-outline" },
      { id: "training", label: "Training", icon: "mdi:content-cut" },
      { id: "defoliation", label: "Defoliation", icon: "mdi:leaf-off" },
      { id: "transplant", label: "Transplant", icon: "mdi:pot-outline" },
      { id: "ipm", label: "IPM", icon: "mdi:shield-bug-outline" },
      { id: "milestone", label: "Milestone", icon: "mdi:flag-variant-outline" },
      { id: "trichome_check", label: "Trichomes", icon: "mdi:magnify" },
    ];

    const expanded = partitionPresetTags(presets, [], true);
    expect(expanded.visiblePresets).toEqual(presets);
    expect(expanded.visiblePresets).not.toBe(presets);
    expect(expanded.hiddenCount).toBe(0);
    expanded.visiblePresets.pop();
    expect(presets).toHaveLength(8);

    // Padded and uppercase selected tags promote matching overflow presets; blank entries are ignored
    const collapsed = partitionPresetTags(presets, ["  ", "  IPM ", "MILESTONE"], false);
    expect(collapsed.visiblePresets.map((t) => t.id)).toEqual([
      "note",
      "watering_feeding",
      "training",
      "defoliation",
      "ipm",
      "milestone",
      "trichome_check",
    ]);
    expect(collapsed.hiddenCount).toBe(1);

    // Custom-only presets with blank ID do not falsely match blank selected entries
    const customPresets: JournalTagMeta[] = [
      { id: "   ", label: "Blank", icon: "mdi:tag" },
      { id: "custom_1", label: "C1", icon: "mdi:tag" },
      { id: "custom_2", label: "C2", icon: "mdi:tag" },
      { id: "custom_3", label: "C3", icon: "mdi:tag" },
      { id: "custom_4", label: "C4", icon: "mdi:tag" },
      { id: "custom_5", label: "C5", icon: "mdi:tag" },
    ];
    const fallback = partitionPresetTags(customPresets, ["   "], false);
    expect(fallback.visiblePresets).toHaveLength(5);
    expect(fallback.hiddenCount).toBe(1);
    expect(fallback.visiblePresets).not.toBe(customPresets);
  });
});

describe("journal/formatters tag input normalization and list operations", () => {
  it("normalizes whitespace, bounds length without splitting UTF-16 surrogate pairs, and handles bad input", () => {
    expect(normalizeTagInput("  Pheno\t\n#1\u00a0Test  ")).toBe("Pheno #1 Test");
    expect(normalizeTagInput("   ")).toBe("");
    expect(normalizeTagInput(null as unknown as string)).toBe("");
    expect(normalizeTagInput(42 as unknown as string)).toBe("");

    // Surrogate pair fitting within 32 code units stays intact
    const exactFit = `${"a".repeat(30)}🌱`;
    expect(normalizeTagInput(exactFit)).toBe(exactFit);
    expect(normalizeTagInput(exactFit)).toHaveLength(32);

    // Surrogate pair straddling index 32 drops the trailing unpaired high surrogate
    const straddling = `${"a".repeat(31)}🌱`;
    const normalized = normalizeTagInput(straddling);
    expect(normalized).toBe("a".repeat(31));
    expect(normalized.length).toBeLessThanOrEqual(32);

    // Trailing space at the cap is trimmed cleanly after slicing
    expect(normalizeTagInput(`${"a".repeat(31)} b`)).toBe("a".repeat(31));
  });

  it("toggles tags case-insensitively, canonicalizes preset IDs, enforces cap, and avoids aliasing", () => {
    const initial = ["  note  ", "Pheno #1"];
    const unchanged = toggleTagInList(initial, "   ");
    expect(unchanged).toEqual(initial);
    expect(unchanged).not.toBe(initial);

    // Removing matches padded existing tag instead of appending a duplicate
    expect(toggleTagInList(initial, "NOTE")).toEqual(["Pheno #1"]);
    expect(initial).toEqual(["  note  ", "Pheno #1"]);

    // Adding canonicalizes built-in preset IDs while preserving custom tag casing
    expect(toggleTagInList([], "  WATERING_FEEDING ")).toEqual(["watering_feeding"]);
    expect(toggleTagInList(["note"], "  Kraut Pheno A ")).toEqual(["note", "Kraut Pheno A"]);

    // Cap blocks new additions but still allows removing an existing tag
    const full = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];
    const capped = toggleTagInList(full, "t9");
    expect(capped).toEqual(full);
    expect(capped).not.toBe(full);
    expect(toggleTagInList(full, "T8")).toEqual(["t1", "t2", "t3", "t4", "t5", "t6", "t7"]);
  });

  it("appends comma-separated tags with built-in/preset canonicalization, dedup, cap, and prototype safety", () => {
    const base = ["  note  ", "   "];
    const emptyOut = addTagsToList(base, "   ");
    expect(emptyOut).toEqual(base);
    expect(emptyOut).not.toBe(base);
    expect(addTagsToList(base, null as unknown as string)).toEqual(base);

    // Built-in preset IDs canonicalize even when presetTags is omitted
    expect(addTagsToList(["note"], "WATERING_FEEDING, TRICHOME_CHECK, Custom Tag")).toEqual([
      "note",
      "watering_feeding",
      "trichome_check",
      "Custom Tag",
    ]);

    // Padded existing tags deduplicate against incoming canonical tags
    expect(addTagsToList(base, "NOTE, training, , TRAINING")).toEqual([
      "  note  ",
      "   ",
      "training",
    ]);

    // Preset labels canonicalize without clobbering preset IDs; blank preset IDs/labels are ignored
    const presets: JournalTagMeta[] = [
      { id: "   ", label: "Ignored", icon: "mdi:tag" },
      { id: "note", label: "Notiz", icon: "mdi:note-text-outline" },
      { id: "custom_preset", label: "note", icon: "mdi:tag" },
      { id: "ipm", label: "", icon: "mdi:shield-bug-outline" },
      { id: "watering_feeding", label: "Gießen / Düngen", icon: "mdi:watering-can-outline" },
    ];
    expect(
      addTagsToList(
        [],
        "Notiz, note, custom_preset, gießen / düngen, constructor, __proto__",
        presets,
      ),
    ).toEqual(["note", "custom_preset", "watering_feeding", "constructor", "__proto__"]);

    // Stops cleanly at MAX_JOURNAL_TAGS and does not mutate input array
    const seven = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
    const result = addTagsToList(seven, "t7, t8, t9, t10");
    expect(result).toEqual([...seven, "t8"]);
    expect(seven).toHaveLength(7);
  });
});

describe("journal/formatters photo removal classification", () => {
  it("classifies shared unlink, keep-entry, permanent deletion, and sparse/malformed timelines", () => {
    const sharedMedia = makeJournalMediaItem({ file_path: "  run-1/shared.jpg  " });
    const otherMedia = makeJournalMediaItem({ file_path: "run-1/second.jpg" });
    const blankMedia = makeJournalMediaItem({ file_path: "   " });

    const timeline: JournalTimelineItem[] = [
      makeEntry({
        entry_id: "no-media-entry",
        media: undefined as unknown as JournalMediaItem[],
      }),
      makeEntry({
        entry_id: "entry-shared-a",
        media: [sharedMedia],
      }),
      makeEntry({
        entry_id: "entry-shared-b",
        media: [makeJournalMediaItem({ file_path: "run-1/shared.jpg" })],
      }),
      makeEntry({
        entry_id: "entry-with-content",
        content: "Detailed feeding log",
        media: [makeJournalMediaItem({ file_path: "run-1/body.jpg" })],
      }),
      makeEntry({
        entry_id: "entry-with-trichomes",
        trichome_reading: { clear_pct: 10, cloudy_pct: 80, amber_pct: 10 },
        media: [makeJournalMediaItem({ file_path: "run-1/tri.jpg" })],
      }),
      makeEntry({
        entry_id: "entry-with-phase-tag",
        tags: [" PHASE_CHANGE "],
        media: [makeJournalMediaItem({ file_path: "run-1/phase.jpg" })],
      }),
      makeEntry({
        entry_id: "entry-with-second-photo",
        media: [makeJournalMediaItem({ file_path: "run-1/first.jpg" }), otherMedia],
      }),
      makeEntry({
        entry_id: "entry-with-blank-other",
        media: [makeJournalMediaItem({ file_path: "run-1/only.jpg" }), blankMedia],
      }),
    ];

    expect(classifyPhotoRemoval(timeline, null, "run-1/shared.jpg")).toBe("delete_permanent");
    expect(classifyPhotoRemoval(timeline, "   ", "run-1/shared.jpg")).toBe("delete_permanent");
    expect(classifyPhotoRemoval(timeline, "entry-shared-a", "   ")).toBe("delete_permanent");
    expect(classifyPhotoRemoval(timeline, "missing-entry", "run-1/unseen.jpg")).toBe(
      "delete_permanent",
    );

    expect(classifyPhotoRemoval(timeline, "entry-shared-a", " run-1/shared.jpg ")).toBe(
      "unlink_shared",
    );
    expect(classifyPhotoRemoval(timeline, "entry-with-content", "run-1/body.jpg")).toBe(
      "delete_keep_entry",
    );
    expect(classifyPhotoRemoval(timeline, "entry-with-trichomes", "run-1/tri.jpg")).toBe(
      "delete_keep_entry",
    );
    expect(classifyPhotoRemoval(timeline, "entry-with-phase-tag", "run-1/phase.jpg")).toBe(
      "delete_keep_entry",
    );
    expect(classifyPhotoRemoval(timeline, "entry-with-second-photo", "run-1/first.jpg")).toBe(
      "delete_keep_entry",
    );
    // Blank media path does not count as remaining content
    expect(classifyPhotoRemoval(timeline, "entry-with-blank-other", "run-1/only.jpg")).toBe(
      "delete_permanent",
    );
    // Matching entry with undefined media still resolves cleanly
    expect(classifyPhotoRemoval(timeline, "no-media-entry", "run-1/unseen.jpg")).toBe(
      "delete_permanent",
    );
  });
});

describe("journal/formatters range stat, run display label, and ZIP summary", () => {
  it("formats range stats with non-finite guards, typographic minus, -0 normalization, and locale parity", () => {
    expect(formatRangeStat(20, null, 25, 1, " °C")).toBeNull();
    expect(formatRangeStat(20, undefined, 25, 1, " °C")).toBeNull();
    expect(formatRangeStat(20, Number.NaN, 25, 1, " °C")).toBeNull();
    expect(formatRangeStat(20, Number.POSITIVE_INFINITY, 25, 0, "%")).toBeNull();
    expect(formatRangeStat(20, Number.NEGATIVE_INFINITY, 25, 1, " °C", "de")).toBeNull();

    // Non-finite min/max drop the range and fall back cleanly to avg
    expect(formatRangeStat(Number.NaN, 24.5, 26.0, 1, " °C")).toBe("24.5 °C");
    expect(formatRangeStat(22.0, 24.5, Number.POSITIVE_INFINITY, 1, " °C")).toBe("24.5 °C");
    expect(formatRangeStat(Number.NEGATIVE_INFINITY, 60.4, 65.0, 0, "%")).toBe("60%");

    // Negative zero and rounded negative zero never display a minus sign; real negatives use `−`
    expect(formatRangeStat(-0.4, -0.2, -0.1, 0, " °C", "en")).toBe("0 °C");
    expect(formatRangeStat(-0.04, -0, -0.01, 1, " °C", "de")).toBe("0,0 °C");
    expect(formatRangeStat(-5.4, -2.1, 1.2, 0, " °C", "en")).toBe("−5–1 °C (avg −2 °C)");
    expect(formatRangeStat(-5.4, -2.1, 1.2, 1, "\u00a0°C", "de_AT")).toBe(
      "−5,4–1,2\u00a0°C (Ø −2,1\u00a0°C)",
    );

    // Inverted bounds normalize to ascending order and DE NBSP units pass through verbatim
    expect(formatRangeStat(26.2, 24.0, 22.1, 1, "\u00a0°C", "de-CH")).toBe(
      "22,1–26,2\u00a0°C (Ø 24,0\u00a0°C)",
    );
    expect(formatRangeStat(55.2, 60.4, 65.8, 0, "\u00a0% rF", "de")).toBe(
      "55–66\u00a0% rF (Ø 60\u00a0% rF)",
    );

    // Invalid decimals and nullish lang degrade safely via shared formatDecimal
    expect(formatRangeStat(20.1, 22.4, 24.9, Number.NaN, " °C", null)).toBe("20–25 °C (avg 22 °C)");
    expect(formatRangeStat(20.1, 22.4, 24.9, -2, " °C", undefined)).toBe("20–25 °C (avg 22 °C)");
  });

  it("resolves runDisplayLabel with display_name > run_name > run_id precedence and trimming", () => {
    expect(
      runDisplayLabel({
        display_name: "  Northern Lights · Jun 2026  ",
        run_name: "Summer Kraut",
        run_id: "run-001",
      }),
    ).toBe("Northern Lights · Jun 2026");
    expect(
      runDisplayLabel({
        display_name: "   ",
        run_name: "  Summer Kraut  ",
        run_id: "run-001",
      }),
    ).toBe("Summer Kraut");
    expect(
      runDisplayLabel({
        display_name: null,
        run_name: "   ",
        run_id: "  run-001  ",
      }),
    ).toBe("run-001");
    expect(
      runDisplayLabel({
        display_name: 123 as unknown as string,
        run_name: undefined,
        run_id: null as unknown as string,
      }),
    ).toBe("");
  });

  it("builds truthful scope-aware ZIP summaries across deserialized runs, multi-camera, and bad counts", () => {
    const enL = JOURNAL_CARD_I18N.en;
    const deL = JOURNAL_CARD_I18N.de;

    // 1) Deserialized JSON payload: selectedRun is a distinct object reference from runs[0]
    const activeRunInList = makeRun({
      run_id: "run-002",
      selector: "current",
      status: "active",
      snapshot_count: 3,
      has_timelapse: false,
      timelapse_url: null,
      timelapse_generate_url: null,
    });
    const selectedRunClone: JournalRunSummary = { ...activeRunInList };
    const archivedRun = makeRun({
      run_id: "run-001",
      selector: "run-001",
      status: "completed",
      snapshot_count: 1,
      has_timelapse: false,
      timelapse_url: null,
      timelapse_generate_url: null,
    });
    const secondaryCamWithTimelapse = makeCamera({
      entity_id: "camera.side",
      snapshot_count: 3,
      timelapse_generate_url: "/api/kraut_control/snapshots/e1/side_tl.gif",
    });

    // Scope "all" must still match selectedRunCameras to activeRunInList by selector
    expect(
      formatZipContentsSummary({
        runs: [activeRunInList, archivedRun],
        selectedRun: selectedRunClone,
        selectedRunCameras: [makeCamera(), secondaryCamWithTimelapse],
        scope: "all",
        timelapseEnabled: true,
        includeHourly: true,
        labels: enL,
      }),
    ).toBe("Markdown, JSON, climate.csv, 4 photos, timelapse");

    // 2) Same run_id without selector distinguishes active vs completed status
    const activeNoSelector = makeRun({
      run_id: "run-001",
      selector: "",
      status: "active",
      snapshot_count: 1,
      timelapse_generate_url: null,
    });
    const archivedSameIdNoSelector = makeRun({
      run_id: "run-001",
      selector: "",
      status: "completed",
      snapshot_count: 1,
      timelapse_generate_url: null,
    });
    expect(
      formatZipContentsSummary({
        runs: [activeNoSelector, archivedSameIdNoSelector],
        selectedRun: { ...archivedSameIdNoSelector },
        selectedRunCameras: [secondaryCamWithTimelapse],
        scope: "all",
        timelapseEnabled: true,
        includeHourly: false,
        labels: deL,
      }),
    ).toBe("Markdown, JSON, 2 Fotos, Zeitraffer");

    // 3) Persisted timelapse with 0 current snapshots uses fallback photo count cleanly
    const staleTimelapseRun = makeRun({
      snapshot_count: 0,
      has_timelapse: true,
      timelapse_url: "/api/kraut_control/snapshots/e1/tl.gif",
    });
    expect(
      formatZipContentsSummary({
        runs: [staleTimelapseRun],
        selectedRun: staleTimelapseRun,
        scope: "run",
        timelapseEnabled: true,
        includeHourly: true,
        labels: enL,
      }),
    ).toBe("Markdown, JSON, climate.csv, 0 photos, timelapse");

    // 4) Disabled timelapse omits timelapse even when has_timelapse is true
    expect(
      formatZipContentsSummary({
        runs: [staleTimelapseRun],
        selectedRun: { ...staleTimelapseRun, snapshot_count: 1 },
        scope: "run",
        timelapseEnabled: false,
        includeHourly: false,
        labels: deL,
      }),
    ).toBe("Markdown, JSON, 1 Foto (Zeitraffer in den Optionen deaktiviert)");

    // 5) Sparse payload with undefined timelapse_generate_url falls back to snapshot_count >= 2;
    //    blank whitespace URLs do not count as a valid timelapse URL
    const sparseRun = makeRun({
      snapshot_count: 2.9,
      has_timelapse: false,
      timelapse_url: "   ",
      timelapse_generate_url: undefined,
    });
    expect(
      formatZipContentsSummary({
        runs: [sparseRun],
        selectedRun: sparseRun,
        scope: "all", // runs.length === 1 falls back to [selectedRun]
        timelapseEnabled: true,
        includeHourly: true,
        labels: enL,
      }),
    ).toBe("Markdown, JSON, climate.csv, 2 photos, timelapse");

    // Explicit blank string timelapse_generate_url does NOT fall back to snapshot_count >= 2
    const blankUrlRun = makeRun({
      snapshot_count: 5,
      has_timelapse: false,
      timelapse_url: "   ",
      timelapse_generate_url: "   ",
    });
    expect(
      formatZipContentsSummary({
        runs: [blankUrlRun],
        selectedRun: blankUrlRun,
        scope: "run",
        timelapseEnabled: true,
        includeHourly: false,
        labels: enL,
      }),
    ).toBe("Markdown, JSON, 5 photos (no timelapse: needs ≥ 2 photos)");

    // 6) Non-finite and negative snapshot counts sanitize safely to 0
    const badCountsRun = makeRun({
      snapshot_count: Number.POSITIVE_INFINITY,
      has_timelapse: false,
      timelapse_url: null,
      timelapse_generate_url: undefined,
    });
    const negCountsRun = makeRun({
      run_id: "run-002",
      selector: "run-002",
      snapshot_count: -4,
      has_timelapse: false,
      timelapse_url: null,
      timelapse_generate_url: null,
    });
    expect(
      formatZipContentsSummary({
        runs: [badCountsRun, negCountsRun],
        selectedRun: badCountsRun,
        scope: "all",
        timelapseEnabled: true,
        includeHourly: false,
        labels: enL,
      }),
    ).toBe("Markdown, JSON (no timelapse: needs ≥ 2 photos)");

    // 7) Special `$&` tokens in localized photo labels are substituted literally
    const dollarLabels: JournalCardLabels = {
      ...enL,
      export_zip_photos_one: "1 $& photo",
    };
    const onePhotoRun = makeRun({ snapshot_count: 1, timelapse_generate_url: null });
    expect(
      formatZipContentsSummary({
        runs: [onePhotoRun],
        selectedRun: onePhotoRun,
        scope: "run",
        timelapseEnabled: false,
        includeHourly: false,
        labels: dollarLabels,
      }),
    ).toBe("Markdown, JSON, 1 $& photo (timelapse disabled in options)");
  });
});
