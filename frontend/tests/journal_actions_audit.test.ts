import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addJournalEntryService,
  captureSnapshotService,
  deleteJournalEntryService,
  patchJournalEntryService,
  saveRunMetadataService,
  updateJournalEntryService,
} from "../src/cards/journal/actions.ts";
import type { EntryEditDraft, RunMetadataDraft } from "../src/cards/journal/formatters.ts";
import type { HomeAssistant } from "../src/types.ts";

function makeMetadataDraft(overrides: Partial<RunMetadataDraft> = {}): RunMetadataDraft {
  return {
    runName: "Winter Kraut",
    cultivar: "Alpine Haze",
    breeder: "Kraut Labs",
    geneticsType: "photoperiod",
    plantCount: "2",
    substrateNote: "Coco",
    dryYieldGrams: "120",
    expectedHarvestDay: "63",
    harvestSlotPreference: "any_time",
    ...overrides,
  };
}

function makeEditDraft(overrides: Partial<EntryEditDraft> = {}): EntryEditDraft {
  return {
    entryId: "e-1",
    tags: ["note"],
    customTagInput: "",
    showMoreTags: false,
    title: "",
    content: "Initial note",
    timestampLocal: "2026-06-14T10:30",
    initialTimestampLocal: "2026-06-14T10:30",
    trichomeClear: "",
    trichomeCloudy: "",
    trichomeAmber: "",
    showTrichomes: false,
    hadTrichomeReading: false,
    cuttingsCount: "",
    hadCuttingsCount: false,
    snapshotPaths: [],
    mediaTimelapseExclusions: {},
    photoPickerOpen: false,
    photoPickerVisibleCount: 24,
    ...overrides,
  };
}

function makeWsHass(
  impl: (msg: Record<string, unknown>) => unknown = () => ({}),
  extras: Partial<HomeAssistant> = {},
): { hass: HomeAssistant; callWS: ReturnType<typeof vi.fn> } {
  const callWS = vi.fn(async (msg: Record<string, unknown>) => impl(msg));
  const hass: HomeAssistant = {
    language: "en",
    ...extras,
    callWS: callWS as unknown as HomeAssistant["callWS"],
  };
  return { hass, callWS };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("journal/actions saveRunMetadataService", () => {
  it("validates required entityId, trims fields, omits blank run_id, and allowlists enums", async () => {
    const { hass, callWS } = makeWsHass();

    await expect(saveRunMetadataService(hass, "   ", "run-1", makeMetadataDraft())).rejects.toThrow(
      "Missing entity_id.",
    );
    await expect(
      saveRunMetadataService(hass, undefined as unknown as string, "run-1", makeMetadataDraft()),
    ).rejects.toThrow("Missing entity_id.");
    expect(callWS).not.toHaveBeenCalled();

    await saveRunMetadataService(
      hass,
      "  sensor.tent_status  ",
      "   ",
      makeMetadataDraft({
        runName: "  Run Alpha  ",
        cultivar: "  Kraut Kush  ",
        breeder: "  Breeder X  ",
        geneticsType: "  AUTOFLOWER  ",
        substrateNote: "  11 L Soil  ",
        harvestSlotPreference: "  END_OF_DARK_PERIOD  ",
      }),
    );

    expect(callWS).toHaveBeenCalledTimes(1);
    const payload = callWS.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.target).toEqual({ entity_id: "sensor.tent_status" });
    const data = payload.service_data as Record<string, unknown>;
    expect("run_id" in data).toBe(false);
    expect(data).toMatchObject({
      run_name: "Run Alpha",
      cultivar: "Kraut Kush",
      breeder: "Breeder X",
      genetics_type: "autoflower",
      substrate_note: "11 L Soil",
      harvest_slot_preference: "end_of_dark_period",
    });

    callWS.mockClear();
    await saveRunMetadataService(
      hass,
      "sensor.tent_status",
      "  run-002  ",
      makeMetadataDraft({
        geneticsType: "landrace",
        harvestSlotPreference: "midnight_only",
      }),
    );
    expect(callWS.mock.calls[0][0].service_data).toMatchObject({
      run_id: "run-002",
      genetics_type: "photoperiod",
      harvest_slot_preference: "any_time",
    });
  });

  it("rejects non-decimal literals, clears non-positive harvest days, and avoids NaN/-0", async () => {
    const { hass, callWS } = makeWsHass();

    const badNumbers = [
      "",
      "   ",
      "0x10",
      "0b101",
      "0o10",
      "1e2",
      "Infinity",
      "-Infinity",
      "NaN",
      "1,2,3",
      "9".repeat(400),
      ".",
      "-",
    ];
    for (const raw of badNumbers) {
      callWS.mockClear();
      await saveRunMetadataService(
        hass,
        "sensor.tent",
        "current",
        makeMetadataDraft({
          plantCount: raw,
          dryYieldGrams: raw,
          expectedHarvestDay: raw,
        }),
      );
      const data = callWS.mock.calls[0][0].service_data as Record<string, unknown>;
      expect(Object.is(data.plant_count, 0)).toBe(true);
      expect(Object.is(data.dry_yield_grams, 0)).toBe(true);
      expect(Object.is(data.expected_harvest_day, 0)).toBe(true);
    }

    // Explicit 0, negative, or <0.5 harvest days clear to 0 instead of clamping up to 21.
    for (const clearDay of ["0", "-0", "-5", "0.4"]) {
      callWS.mockClear();
      await saveRunMetadataService(
        hass,
        "sensor.tent",
        "current",
        makeMetadataDraft({
          plantCount: "-0",
          dryYieldGrams: "-0.0",
          expectedHarvestDay: clearDay,
        }),
      );
      const data = callWS.mock.calls[0][0].service_data as Record<string, unknown>;
      expect(Object.is(data.plant_count, 0)).toBe(true);
      expect(Object.is(data.dry_yield_grams, 0)).toBe(true);
      expect(Object.is(data.expected_harvest_day, 0)).toBe(true);
    }

    // Positive harvest days clamp to [21, 240] and European decimal commas parse cleanly.
    callWS.mockClear();
    await saveRunMetadataService(
      hass,
      "sensor.tent",
      "current",
      makeMetadataDraft({
        plantCount: "+3.4",
        dryYieldGrams: ",5",
        expectedHarvestDay: "10",
      }),
    );
    expect(callWS.mock.calls[0][0].service_data).toMatchObject({
      plant_count: 3,
      dry_yield_grams: 0.5,
      expected_harvest_day: 21,
    });

    callWS.mockClear();
    await saveRunMetadataService(
      hass,
      "sensor.tent",
      "current",
      makeMetadataDraft({
        dryYieldGrams: "125,75",
        expectedHarvestDay: "63,4",
      }),
    );
    expect(callWS.mock.calls[0][0].service_data).toMatchObject({
      dry_yield_grams: 125.75,
      expected_harvest_day: 63,
    });
  });

  it("does not mutate the caller draft object", async () => {
    const { hass } = makeWsHass();
    const draft = makeMetadataDraft({ runName: "  Untouched  " });
    const snapshot = { ...draft };
    await saveRunMetadataService(hass, "sensor.tent", "current", draft);
    expect(draft).toEqual(snapshot);
  });
});

describe("journal/actions addJournalEntryService", () => {
  it("validates entityId, archived run_id, timestamps, trichomes, and empty entries", async () => {
    const { hass, callWS } = makeWsHass();

    await expect(
      addJournalEntryService(hass, "  ", {
        runId: "current",
        isArchivedRun: false,
        content: "Note",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      }),
    ).rejects.toThrow("Missing entity_id.");

    // Archived runs must reject blank runId or "current" to avoid writing into the active run.
    for (const badRunId of ["", "   ", "current", " CURRENT "]) {
      await expect(
        addJournalEntryService(hass, "sensor.tent", {
          runId: badRunId,
          isArchivedRun: true,
          content: "Archived note",
          tags: ["note"],
          noteTimestamp: "",
          photoMode: "none",
        }),
      ).rejects.toThrow();
    }

    // Invalid non-empty timestamp fails fast rather than falling back to live capture.
    await expect(
      addJournalEntryService(hass, "sensor.tent", {
        runId: "current",
        isArchivedRun: false,
        content: "Backdate typo",
        tags: ["note"],
        noteTimestamp: "2026-02-31T12:00",
        photoMode: "capture",
      }),
    ).rejects.toThrow("Invalid journal timestamp");

    // Empty content fails fast, including when live photo capture is suppressed by archiving/backdating.
    await expect(
      addJournalEntryService(hass, "sensor.tent", {
        runId: "current",
        isArchivedRun: false,
        title: "   ",
        content: "  ",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      }),
    ).rejects.toThrow("Journal entry must include");

    await expect(
      addJournalEntryService(hass, "sensor.tent", {
        runId: "run-001",
        isArchivedRun: true,
        content: "",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "capture",
      }),
    ).rejects.toThrow("Journal entry must include");

    // Invalid trichome triples are rejected before hitting HA.
    const badTrichomes = [
      { clear: Number.NaN, cloudy: 50, amber: 50 },
      { clear: Number.POSITIVE_INFINITY, cloudy: 0, amber: 0 },
      { clear: 10.5, cloudy: 79.5, amber: 10 },
      { clear: -5, cloudy: 95, amber: 10 },
      { clear: 101, cloudy: 0, amber: -1 },
      { clear: 10, cloudy: 70, amber: 10 },
      { clear: 0, cloudy: 101, amber: 0 },
      { clear: 0, cloudy: 0, amber: 101 },
    ];
    for (const tri of badTrichomes) {
      await expect(
        addJournalEntryService(hass, "sensor.tent", {
          runId: "current",
          isArchivedRun: false,
          content: "Check",
          tags: ["trichome_check"],
          noteTimestamp: "",
          photoMode: "none",
          trichomeReading: tri,
        }),
      ).rejects.toThrow("Invalid trichome reading");
    }

    expect(callWS).not.toHaveBeenCalled();
  });

  it("sanitizes tags, snapshotPaths, title/content, trichomes, and isolates caller mutations", async () => {
    const { hass, callWS } = makeWsHass(() => ({
      response: { entry: { snapshot_status: "  captured  " } },
    }));

    const tags = [
      "  NOTE ",
      "   ",
      "note",
      "Watering_Feeding",
      "  Pheno   #1 ",
      "constructor",
      "toString",
      "__proto__",
      "tag6",
      "tag7",
      "tag8",
      "overflow-dropped",
    ];
    const snapshotPaths = [
      "  /snapshots/run-1/a.jpg  ",
      "",
      "   ",
      "snapshots/run-1/a.jpg",
      "///snapshots/run-1/b..2.jpg",
      "s3.jpg",
      "s4.jpg",
      "s5.jpg",
      "s6.jpg",
      "s7.jpg",
      "s8.jpg",
      "s9-dropped.jpg",
    ];
    const trichomeReading = { clear: -0, cloudy: 80, amber: 20 };

    const res = await addJournalEntryService(hass, " sensor.tent ", {
      runId: "  run-001  ",
      isArchivedRun: true,
      title: "  Top bud check  ",
      content: "  ## Notes  ",
      tags,
      starred: true,
      noteTimestamp: " 2026-06-14T10:30 ",
      photoMode: "capture",
      snapshotPaths,
      trichomeReading,
    });

    // Mutate caller inputs after invocation to confirm complete isolation.
    tags.push("mutated");
    snapshotPaths.push("mutated.jpg");
    trichomeReading.clear = 99;

    expect(res.snapshotStatus).toBe("captured");
    expect(res.isoTimestamp).toMatch(/^2026-06-14T\d{2}:\d{2}:00\.000Z$/);

    const msg = callWS.mock.calls[0][0] as Record<string, unknown>;
    expect(msg.target).toEqual({ entity_id: "sensor.tent" });
    const data = msg.service_data as Record<string, unknown>;
    expect(data).toEqual({
      title: "Top bud check",
      content: "## Notes",
      starred: true,
      tags: [
        "note",
        "watering_feeding",
        "Pheno #1",
        "constructor",
        "toString",
        "__proto__",
        "tag6",
        "tag7",
      ],
      attach_snapshot: false,
      trichome_clear_pct: 0,
      trichome_cloudy_pct: 80,
      trichome_amber_pct: 20,
      snapshot_paths: [
        "snapshots/run-1/a.jpg",
        "snapshots/run-1/b..2.jpg",
        "s3.jpg",
        "s4.jpg",
        "s5.jpg",
        "s6.jpg",
        "s7.jpg",
        "s8.jpg",
      ],
      timestamp: res.isoTimestamp,
      run_id: "run-001",
    });
    expect(Object.is(data.trichome_clear_pct, 0)).toBe(true);
  });

  it("rejects traversal, backslash, NUL, and slash-only snapshot paths", async () => {
    const { hass, callWS } = makeWsHass();
    for (const badPath of ["///", "../secret.jpg", "a/../b.jpg", "a\\b.jpg", "a\0b.jpg"]) {
      await expect(
        addJournalEntryService(hass, "sensor.tent", {
          runId: "current",
          isArchivedRun: false,
          content: "Linked photo",
          tags: ["note"],
          noteTimestamp: "",
          photoMode: "none",
          snapshotPaths: [badPath],
        }),
      ).rejects.toThrow("Invalid snapshot path");
    }
    expect(callWS).not.toHaveBeenCalled();
  });

  it("suppresses live capture when explicit photos are linked and allows photo-only entries", async () => {
    const { hass, callWS } = makeWsHass(() => ({
      response: { entries: [{ snapshot_status: "reused_latest" }] },
    }));

    const linked = await addJournalEntryService(hass, "sensor.tent", {
      runId: "current",
      isArchivedRun: false,
      content: "",
      tags: [],
      noteTimestamp: "",
      photoMode: "capture",
      snapshotPaths: ["snapshots/a.jpg"],
    });
    expect(linked.snapshotStatus).toBe("reused_latest");
    expect(callWS.mock.calls[0][0].service_data).toEqual({
      content: "",
      tags: [],
      attach_snapshot: false,
      snapshot_paths: ["snapshots/a.jpg"],
    });

    callWS.mockResolvedValueOnce({ entries: [{ snapshot_status: "captured" }] });
    const liveOnly = await addJournalEntryService(hass, "sensor.tent", {
      runId: "current",
      isArchivedRun: false,
      content: "",
      tags: [],
      noteTimestamp: "",
      photoMode: "capture",
    });
    expect(liveOnly.snapshotStatus).toBe("captured");
    expect(callWS.mock.calls[1][0].service_data).toEqual({
      content: "",
      tags: [],
      attach_snapshot: true,
    });
  });

  it("handles malformed, null, array, prototype-inherited, and empty return_response payloads", async () => {
    const inheritedEntry = Object.create({ snapshot_status: "inherited" }) as Record<
      string,
      unknown
    >;
    const responses: unknown[] = [
      null,
      undefined,
      "ok",
      42,
      ["not-a-record"],
      { response: null },
      { response: "primitive" },
      { response: undefined, entry: { snapshot_status: "flat_fallback" } },
      { response: { entry: null } },
      { response: { entry: { snapshot_status: 123 } } },
      { response: { entry: { snapshot_status: { nested: true } } } },
      { response: { entry: inheritedEntry } },
      { response: { entries: [] } },
      { response: { entries: [null] } },
      { response: { entries: "not-an-array" } },
    ];

    const results: string[] = [];
    for (const resp of responses) {
      const { hass } = makeWsHass(() => resp);
      const out = await addJournalEntryService(hass, "sensor.tent", {
        runId: "current",
        isArchivedRun: false,
        content: "Entry",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      });
      results.push(out.snapshotStatus);
    }

    expect(results).toEqual([
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "flat_fallback",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
  });

  it("falls back to hass.callService with returnResponse and reports missing transport cleanly", async () => {
    const callService = vi.fn(async () => ({
      response: { entry: { snapshot_status: "dark_period_flowering_guard" } },
    }));
    const serviceOnlyHass = {
      language: "en",
      callService,
    } as unknown as HomeAssistant;

    const out = await addJournalEntryService(serviceOnlyHass, "sensor.tent", {
      runId: "current",
      isArchivedRun: false,
      content: "Night check",
      tags: ["note"],
      noteTimestamp: "",
      photoMode: "capture",
    });
    expect(out.snapshotStatus).toBe("dark_period_flowering_guard");
    expect(callService).toHaveBeenCalledWith(
      "kraut_control",
      "add_journal_entry",
      expect.objectContaining({ content: "Night check", attach_snapshot: true }),
      { entity_id: "sensor.tent" },
      undefined,
      true,
    );

    const noTransportEn = { language: "en" } as unknown as HomeAssistant;
    await expect(
      addJournalEntryService(noTransportEn, "sensor.tent", {
        runId: "current",
        isArchivedRun: false,
        content: "Note",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      }),
    ).rejects.toThrow("Home Assistant service transport unavailable.");

    const noTransportDe = { locale: { language: "de-DE" } } as unknown as HomeAssistant;
    await expect(
      addJournalEntryService(noTransportDe, "sensor.tent", {
        runId: "current",
        isArchivedRun: false,
        content: "Notiz",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      }),
    ).rejects.toThrow("Home-Assistant-Diensttransport nicht verfügbar.");
  });
});

describe("journal/actions updateJournalEntryService", () => {
  it("validates IDs, sanitizes payload, and builds prototype-safe timelapse exclusion maps", async () => {
    const { hass, callWS } = makeWsHass();

    await expect(
      updateJournalEntryService(hass, " ", "run-1", makeEditDraft(), "Note"),
    ).rejects.toThrow("Missing entity_id.");
    await expect(
      updateJournalEntryService(
        hass,
        "sensor.tent",
        "run-1",
        makeEditDraft({ entryId: "   " }),
        "Note",
      ),
    ).rejects.toThrow("Missing entry_id.");
    expect(callWS).not.toHaveBeenCalled();

    // Inherited prototype properties must never leak into media_exclude_from_timelapse.
    const protoExclusions = Object.create({
      "snapshots/a.jpg": true,
      toString: true,
    }) as Record<string, boolean>;
    protoExclusions["  /snapshots/b.jpg  "] = true;
    protoExclusions["   "] = true;
    protoExclusions["snapshots/removed.jpg"] = true;
    Object.defineProperty(protoExclusions, "__proto__", {
      value: true,
      enumerable: true,
      configurable: true,
    });

    await updateJournalEntryService(
      hass,
      "  sensor.tent  ",
      "   ",
      makeEditDraft({
        entryId: "  e-42  ",
        tags: ["  NOTE ", "note", "  Training  ", "   "],
        title: "  Entry Title  ",
        content: "  **Markdown**  ",
        snapshotPaths: ["toString", "snapshots/a.jpg", " /snapshots/b.jpg ", "__proto__"],
        mediaTimelapseExclusions: protoExclusions,
        timestampLocal: "  2026-06-14T10:30  ",
        initialTimestampLocal: "2026-06-14T10:30",
      }),
      "  **Trimmed Markdown**  ",
    );

    const data = callWS.mock.calls[0][0].service_data as Record<string, unknown>;
    expect(callWS.mock.calls[0][0].target).toEqual({ entity_id: "sensor.tent" });
    expect("run_id" in data).toBe(false);
    expect("timestamp" in data).toBe(false);
    expect(data.entry_id).toBe("e-42");
    expect(data.title).toBe("Entry Title");
    expect(data.content).toBe("**Trimmed Markdown**");
    expect(data.tags).toEqual(["note", "training"]);
    expect(data.snapshot_paths).toEqual([
      "toString",
      "snapshots/a.jpg",
      "snapshots/b.jpg",
      "__proto__",
    ]);

    const tlMap = data.media_exclude_from_timelapse as Record<string, boolean>;
    expect(Object.keys(tlMap).sort()).toEqual(["__proto__", "snapshots/b.jpg"]);
    expect(tlMap["snapshots/b.jpg"]).toBe(true);
    expect(Object.hasOwn(tlMap, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(tlMap, "__proto__")?.value).toBe(true);
    expect(Object.getPrototypeOf(tlMap)).toBe(Object.prototype);
    expect(Object.hasOwn(tlMap, "toString")).toBe(false);
    expect(Object.hasOwn(tlMap, "snapshots/a.jpg")).toBe(false);
  });

  it("handles trichome updates, clears, no-ops, and rejects invalid trichome/timestamp edits", async () => {
    const { hass, callWS } = makeWsHass();

    // showTrichomes=true with all empty inputs and hadTrichomeReading=false omits trichome keys.
    await updateJournalEntryService(
      hass,
      "sensor.tent",
      "run-1",
      makeEditDraft({
        title: "   ",
        content: "Title cleared",
        showTrichomes: true,
        hadTrichomeReading: false,
        timestampLocal: "",
        initialTimestampLocal: "2026-06-14T10:30",
      }),
    );
    const firstData = callWS.mock.calls[0][0].service_data as Record<string, unknown>;
    expect(firstData.title).toBeNull();
    expect(firstData.content).toBe("Title cleared");
    expect("trichome_clear_pct" in firstData).toBe(false);
    expect("timestamp" in firstData).toBe(false);

    // Invalid provided trichome split throws instead of silently dropping trichome fields.
    await expect(
      updateJournalEntryService(
        hass,
        "sensor.tent",
        "run-1",
        makeEditDraft({
          showTrichomes: true,
          trichomeClear: "10",
          trichomeCloudy: "70",
          trichomeAmber: "10",
        }),
        "Broken trichomes",
      ),
    ).rejects.toThrow("Invalid trichome reading");

    // Invalid edited timestamp throws instead of silently ignoring the timestamp edit.
    await expect(
      updateJournalEntryService(
        hass,
        "sensor.tent",
        "run-1",
        makeEditDraft({
          timestampLocal: "2026-02-31T10:30",
          initialTimestampLocal: "2026-06-14T10:30",
        }),
        "Broken timestamp",
      ),
    ).rejects.toThrow("Invalid journal timestamp");

    expect(callWS).toHaveBeenCalledTimes(1);
  });
});

describe("journal/actions patch, delete, capture, and error extraction", () => {
  it("sanitizes patch payloads, short-circuits empty patches, and isolates caller objects", async () => {
    const { hass, callWS } = makeWsHass();

    await expect(
      patchJournalEntryService(hass, "", "run-1", "e-1", { starred: true }),
    ).rejects.toThrow("Missing entity_id.");
    await expect(
      patchJournalEntryService(hass, "sensor.tent", "run-1", "   ", { starred: true }),
    ).rejects.toThrow("Missing entry_id.");

    // Empty patch or blank-only timelapse map makes zero HA calls.
    await patchJournalEntryService(hass, "sensor.tent", "run-1", "e-1", {});
    await patchJournalEntryService(hass, "sensor.tent", "run-1", "e-1", {
      mediaExcludeFromTimelapse: { "   ": true },
    });
    expect(callWS).not.toHaveBeenCalled();

    const snapList = [" /a.jpg ", "a.jpg", "  "];
    const exclObj = Object.assign(Object.create({ "inherited.jpg": true }), {
      " /a.jpg ": true,
      "   ": false,
    }) as Record<string, boolean>;

    await patchJournalEntryService(hass, " sensor.tent ", "  ", " e-1 ", {
      title: "  Headline  ",
      content: "  Caption  ",
      starred: false,
      snapshotPaths: snapList,
      mediaExcludeFromTimelapse: exclObj,
    });

    snapList.push("later.jpg");
    exclObj["/a.jpg"] = false;

    expect(callWS).toHaveBeenCalledTimes(1);
    const data = callWS.mock.calls[0][0].service_data as Record<string, unknown>;
    expect(callWS.mock.calls[0][0].target).toEqual({ entity_id: "sensor.tent" });
    expect("run_id" in data).toBe(false);
    expect(data).toEqual({
      entry_id: "e-1",
      title: "Headline",
      content: "Caption",
      starred: false,
      snapshot_paths: ["a.jpg"],
      media_exclude_from_timelapse: { "a.jpg": true },
    });

    // Explicit null/blank title and empty content/snapshotPaths still send a patch (clear).
    callWS.mockClear();
    await patchJournalEntryService(hass, "sensor.tent", "run-1", "e-1", {
      title: null,
      content: "   ",
      snapshotPaths: [],
    });
    expect(callWS.mock.calls[0][0].service_data).toEqual({
      entry_id: "e-1",
      run_id: "run-1",
      title: null,
      content: "",
      snapshot_paths: [],
    });

    callWS.mockClear();
    await patchJournalEntryService(hass, "sensor.tent", "run-1", "e-1", {
      title: "   ",
    });
    expect(callWS.mock.calls[0][0].service_data).toEqual({
      entry_id: "e-1",
      run_id: "run-1",
      title: null,
    });
  });

  it("validates deleteJournalEntryService and enforces allow_dark=false on captureSnapshotService", async () => {
    const { hass, callWS } = makeWsHass();

    await expect(deleteJournalEntryService(hass, " ", "run-1", "e-1")).rejects.toThrow(
      "Missing entity_id.",
    );
    await expect(deleteJournalEntryService(hass, "sensor.tent", "run-1", " ")).rejects.toThrow(
      "Missing entry_id.",
    );
    await expect(captureSnapshotService(hass, "   ")).rejects.toThrow("Missing entity_id.");
    expect(callWS).not.toHaveBeenCalled();

    await deleteJournalEntryService(hass, " sensor.tent ", "   ", " e-9 ");
    expect(callWS.mock.calls[0][0]).toMatchObject({
      service: "delete_journal_entry",
      target: { entity_id: "sensor.tent" },
      service_data: { entry_id: "e-9" },
    });
    expect("run_id" in (callWS.mock.calls[0][0].service_data as Record<string, unknown>)).toBe(
      false,
    );

    await captureSnapshotService(hass, " sensor.tent ", "   ");
    expect(callWS.mock.calls[1][0]).toMatchObject({
      service: "capture_snapshot",
      target: { entity_id: "sensor.tent" },
      service_data: { allow_dark: false },
    });
    expect(
      "camera_entity_id" in (callWS.mock.calls[1][0].service_data as Record<string, unknown>),
    ).toBe(false);
  });

  it("normalizes HA plain-object and malformed service errors via extractHaErrorMessage", async () => {
    const plainHaErr = { code: "home_assistant_error", message: "Run not found" };
    const { hass: hassObj } = makeWsHass(() => Promise.reject(plainHaErr));
    const err1 = await deleteJournalEntryService(hassObj, "sensor.tent", "run-1", "e-1").catch(
      (e: unknown) => e,
    );
    expect(err1).toBeInstanceOf(Error);
    expect((err1 as Error).message).toBe("Run not found");
    expect((err1 as Error).cause).toBe(plainHaErr);

    const { hass: hassDeEmpty } = makeWsHass(() => Promise.reject({ message: "[object Object]" }), {
      locale: { language: "de" },
    });
    await expect(
      addJournalEntryService(hassDeEmpty, "sensor.tent", {
        runId: "current",
        isArchivedRun: false,
        content: "Note",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      }),
    ).rejects.toThrow("Unbekannter Fehler");

    const originalErr = new Error("Exact Error");
    const { hass: hassExact } = makeWsHass(() => Promise.reject(originalErr));
    const caughtExact = await captureSnapshotService(hassExact, "sensor.tent").catch(
      (e: unknown) => e,
    );
    expect(caughtExact).toBe(originalErr);

    const spacedErr = new Error("  Trimmed error  ");
    const { hass: hassSpaced } = makeWsHass(() => Promise.reject(spacedErr));
    const caughtSpaced = await captureSnapshotService(hassSpaced, "sensor.tent").catch(
      (e: unknown) => e,
    );
    expect(caughtSpaced).toBe(spacedErr);

    const callServiceFail = vi.fn(async () => {
      throw { code: "validation_error", message: "Camera offline" };
    });
    const serviceOnlyHass = {
      language: "en",
      callService: callServiceFail,
    } as unknown as HomeAssistant;
    await expect(
      addJournalEntryService(serviceOnlyHass, "sensor.tent", {
        runId: "current",
        isArchivedRun: false,
        content: "Snap",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "capture",
      }),
    ).rejects.toThrow("Camera offline");
  });
});
