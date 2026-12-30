import assert from "node:assert/strict";
import { describe, expectTypeOf, test } from "vitest";

import type { AiHistoryTurnPayload } from "../src/cards/field_guide/ai_client.ts";
import { type CALC_SLIDER_SPECS, VALID_CALC_KINDS } from "../src/cards/field_guide/constants.ts";
import { readLiveTent } from "../src/cards/field_guide/live.ts";
import type { StatusTone } from "../src/cards/field_guide/physics.ts";
import type {
  AiAnalysisResult,
  AiCameraScope,
  AiChatMessage,
  AiChatRole,
  AiPhotoDraft,
  AiSaveMode,
  BadgeState,
  BadgeToneClass,
  CalculatorInputs,
  CalculatorKey,
  DliCalcMode,
  FieldGuideLocale,
  FieldGuideUiStrings,
  GeneticsMode,
  GlossaryItem,
  HandbookChapter,
  HandbookMode,
  LiveEntryChartPoint,
  LiveJarReading,
  LiveTentReading,
  LiveZoneReading,
  PhaseChartMetric,
  SettingsFinderItem,
  SettingsFinderSource,
  TentAiState,
  TriageSymptom,
  TriageZone,
} from "../src/cards/field_guide/types.ts";
import type { FieldGuideUiStrings as GeneratedFieldGuideUiStrings } from "../src/generated/i18n/field_guide_types.ts";
import type {
  FieldGuideTabKey,
  JournalAiMetadata,
  LastAiCheckInfo,
  PhaseTipTarget,
  TentContext,
} from "../src/generated/ws_types.ts";
import {
  type FieldGuideDeepLink,
  type HandbookMode as SharedHandbookMode,
  VALID_FIELD_GUIDE_TABS,
} from "../src/shared/field_guide_links.ts";
import { createMockHass, loadFieldGuideLocale } from "./dom_helper.ts";

describe("Field Guide type contracts", () => {
  test("re-exports and i18n-derived unions stay in exact parity with generated and shared contracts", () => {
    expectTypeOf<FieldGuideUiStrings>().toEqualTypeOf<GeneratedFieldGuideUiStrings>();
    expectTypeOf<HandbookMode>().toEqualTypeOf<SharedHandbookMode>();
    expectTypeOf<HandbookMode>().toEqualTypeOf<NonNullable<FieldGuideDeepLink["handbookMode"]>>();
    expectTypeOf<FieldGuideTabKey>().toEqualTypeOf<keyof FieldGuideUiStrings["tabs"]>();

    expectTypeOf<CalculatorKey>().toEqualTypeOf<keyof FieldGuideUiStrings["calc_tabs"]>();
    expectTypeOf<CalculatorKey>().toEqualTypeOf<"dli" | "vpd" | "night" | "ec" | "calibration">();
    expectTypeOf<SettingsFinderSource>().toEqualTypeOf<
      keyof FieldGuideUiStrings["setup_where_sources"]
    >();

    expectTypeOf<GeneticsMode>().toEqualTypeOf<"photoperiod" | "autoflower">();
    expectTypeOf<DliCalcMode>().toEqualTypeOf<"ppfd_to_dli" | "dli_to_ppfd">();
    expectTypeOf<AiCameraScope>().toEqualTypeOf<"primary" | "all">();
    expectTypeOf<AiSaveMode>().toEqualTypeOf<"latest" | "thread">();
    expectTypeOf<AiChatRole>().toEqualTypeOf<AiHistoryTurnPayload["role"]>();
    expectTypeOf<BadgeToneClass>().toEqualTypeOf<StatusTone>();

    const enLocale = loadFieldGuideLocale("en");
    assert.deepEqual([...VALID_CALC_KINDS].sort(), Object.keys(enLocale.ui.calc_tabs).sort());
    assert.deepEqual([...VALID_FIELD_GUIDE_TABS].sort(), Object.keys(enLocale.ui.tabs).sort());
  });

  test("aligns with ws_types payloads for charts, AI metadata, saved entries, and live telemetry", () => {
    expectTypeOf<PhaseChartMetric>().toEqualTypeOf<PhaseTipTarget["key"]>();
    expectTypeOf<LiveTentReading[PhaseChartMetric]>().toEqualTypeOf<number | null>();
    expectTypeOf<LiveEntryChartPoint["phase"]>().toEqualTypeOf<TentContext["phase"]>();

    expectTypeOf<TentAiState["savedEntry"]>().toEqualTypeOf<LastAiCheckInfo | null>();
    expectTypeOf<NonNullable<TentContext["last_ai_check"]>>().toEqualTypeOf<LastAiCheckInfo>();
    expectTypeOf<AiAnalysisResult["included_sections"]>().toExtend<
      JournalAiMetadata["included_sections"]
    >();
    expectTypeOf<AiChatMessage["includedSections"]>().toExtend<
      JournalAiMetadata["included_sections"]
    >();

    expectTypeOf<keyof Omit<CalculatorInputs, "dliMode">>().toEqualTypeOf<
      keyof typeof CALC_SLIDER_SPECS
    >();

    const ctx: TentContext = {
      entry_id: "entry_main",
      name: "Main Tent",
      phase: "early_flower",
      is_lights_on: true,
      targets: { hours_on: 12 },
      entities: {
        status: "sensor.main_status",
        temp: "sensor.main_temp",
        rh: "sensor.main_rh",
        vpd: "sensor.main_vpd",
        dli: "sensor.main_dli",
        zones: [{ name: "Zone A", substrate: "coco_rockwool", vwc: "sensor.zone_a_vwc" }],
        jars: [{ name: "Jar 1", rh: "sensor.jar_1_rh", burp_threshold: 63 }],
      },
    };
    const { hass } = createMockHass({
      states: {
        "sensor.main_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.main_temp": { state: "24.8" },
        "sensor.main_rh": { state: "52" },
        "sensor.main_vpd": { state: "1.26" },
        "sensor.main_dli": { state: "39.4" },
        "sensor.zone_a_vwc": { state: "54.0" },
        "sensor.jar_1_rh": { state: "61.2" },
      },
      payload: null,
    });

    const reading: LiveTentReading | null = readLiveTent(ctx, hass);
    assert.ok(reading);
    const point: LiveEntryChartPoint = { name: ctx.name, phase: ctx.phase, live: reading };
    const metrics: readonly PhaseChartMetric[] = ["vpd", "temp", "rh", "dli"];
    for (const metric of metrics) {
      assert.equal(typeof point.live?.[metric], "number");
    }
    assert.equal(reading.zones.length, 1);
    assert.equal(reading.zones[0].vwc, 54);
    assert.equal(reading.jars.length, 1);
    assert.equal(reading.jars[0].burpThreshold, 63);
  });

  test("EN and DE Field Guide locale JSON files structurally conform to FieldGuideLocale", () => {
    for (const lang of ["en", "de"] as const) {
      const loc: FieldGuideLocale = loadFieldGuideLocale(lang);
      const validSources = new Set(Object.keys(loc.ui.setup_where_sources));

      assert.ok(loc.triage_zones.length > 0, `${lang} has triage zones`);
      for (const zone of loc.triage_zones) {
        assert.equal(typeof zone.id, "string");
        assert.equal(typeof zone.label, "string");
        assert.ok(zone.symptoms.length > 0, `${lang} zone ${zone.id} has symptoms`);
        for (const symptom of zone.symptoms) {
          assert.equal(typeof symptom.id, "string");
          assert.equal(typeof symptom.cause, "string");
          assert.ok(Array.isArray(symptom.check) && symptom.check.length > 0);
          assert.equal(typeof symptom.chapter, "string");
        }
      }

      assert.ok(loc.chapters.length > 0, `${lang} has chapters`);
      for (const chapter of loc.chapters) {
        assert.equal(typeof chapter.num, "string");
        assert.equal(typeof chapter.title, "string");
        assert.equal(typeof chapter.file, "string");
        if (chapter.points !== undefined) {
          assert.ok(Array.isArray(chapter.points));
        }
      }

      assert.ok(loc.glossary.length > 0, `${lang} has glossary terms`);
      for (const item of loc.glossary) {
        assert.equal(typeof item.term, "string");
        assert.equal(typeof item.cat, "string");
        assert.equal(typeof item.def, "string");
        assert.equal(typeof item.file, "string");
      }

      assert.ok(loc.settings_map && loc.settings_map.length > 0, `${lang} has settings_map`);
      for (const entry of loc.settings_map) {
        assert.ok(
          validSources.has(entry.source),
          `${lang} settings_map[${entry.id}] source ${entry.source} exists in ui.setup_where_sources`,
        );
      }
    }
  });

  test("enforces readonly snapshot immutability and strict BadgeToneClass while keeping controller state mutable", () => {
    const checkImmutability = (
      loc: FieldGuideLocale,
      zone: TriageZone,
      symptom: TriageSymptom,
      chapter: HandbookChapter,
      glossaryItem: GlossaryItem,
      finderItem: SettingsFinderItem,
      liveZone: LiveZoneReading,
      liveJar: LiveJarReading,
      liveTent: LiveTentReading,
      chartPoint: LiveEntryChartPoint,
      aiResult: AiAnalysisResult,
      photoDraft: AiPhotoDraft,
      calcInputs: CalculatorInputs,
      badge: BadgeState,
      chatMsg: AiChatMessage,
      tentAi: TentAiState,
    ): void => {
      // @ts-expect-error Cached locale root properties are readonly
      loc.decimal_sep = ",";
      // @ts-expect-error Triage zone metadata is readonly
      zone.label = "mutated";
      // @ts-expect-error Triage symptom checklists are readonly
      symptom.check.push("extra");
      // @ts-expect-error Handbook chapter points are readonly
      chapter.points?.push("extra");
      // @ts-expect-error Glossary items are readonly
      glossaryItem.term = "mutated";
      // @ts-expect-error Settings finder items are readonly
      finderItem.topic = "mutated";

      // @ts-expect-error Live zone telemetry snapshots are readonly
      liveZone.vwc = 50;
      // @ts-expect-error Live jar telemetry snapshots are readonly
      liveJar.rh = 60;
      // @ts-expect-error Live tent snapshots and their zone/jar lists are readonly
      liveTent.zones.push(liveZone);
      // @ts-expect-error Live tent jar lists are readonly
      liveTent.jars.push(liveJar);
      // @ts-expect-error Chart points are readonly
      chartPoint.name = "mutated";

      // @ts-expect-error AI analysis responses are readonly
      aiResult.analysis = "mutated";
      // @ts-expect-error Uploaded photo drafts are readonly
      photoDraft.base64 = "mutated";
      // @ts-expect-error Calculator input snapshots are readonly
      calcInputs.ppfd = 900;
      // @ts-expect-error Badge states are readonly
      badge.text = "mutated";

      // @ts-expect-error BadgeState.cls rejects non-canonical CSS tone classes
      const badBadge: BadgeState = { cls: "badge-error", text: "Invalid" };
      void badBadge;

      // Mutable controller-owned AI chat state remains writable in place.
      chatMsg.content = "Updated bubble text";
      tentAi.focus = "Updated focus";
      tentAi.messages.push(chatMsg);
      tentAi.photos.push(photoDraft);
    };

    const validBadge: BadgeState = { cls: "badge-ok", text: "In target range" };
    assert.equal(validBadge.cls, "badge-ok");
    assert.equal(typeof checkImmutability, "function");
  });
});
