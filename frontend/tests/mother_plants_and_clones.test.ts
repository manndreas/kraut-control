import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import { computeCalculatorState } from "../src/cards/field_guide/physics.ts";
import type { FieldGuideLocale } from "../src/cards/field_guide/types.ts";
import {
  addJournalEntryService,
  saveRunMetadataService,
  updateJournalEntryService,
} from "../src/cards/journal/actions.ts";
import {
  classifyPhotoRemoval,
  createDefaultComposerDraft,
  type EntryEditDraft,
  entryDraftHasContent,
  hasCuttingsTag,
  isMotherRunTypeBlocked,
  parseOptionalCuttingsCount,
  partitionPresetTags,
  shouldPromoteCuttingsTag,
  tagColor,
  tagIcon,
} from "../src/cards/journal/formatters.ts";
import type { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import { buildMacroTimeline } from "../src/cards/journal/timeline.ts";
import type { KrautControlOverviewCard } from "../src/cards/overview/overview-card.ts";
import "../src/cards/overview/overview-card.ts";
import { getPhaseVisualMeta } from "../src/cards/phase_tip/helpers.ts";
import {
  availableRunTabs,
  phaseIcon,
  START_NEW_INITIAL_PHASES,
  startNewInitialPhaseLabel,
} from "../src/cards/run/helpers.ts";
import { forecastMethodLabelKey } from "../src/cards/run/render_energy.ts";
import { createDefaultStartNewDraft } from "../src/cards/run/render_lifecycle.ts";
import type { KrautControlRunCard } from "../src/cards/run/run-card.ts";
import "../src/cards/journal/journal-card.ts";
import "../src/cards/run/run-card.ts";
import "../src/features/climate-feature.ts";
import type { KrautControlClimateFeature } from "../src/features/climate-feature.ts";
import { PHASE_COLORS, phaseAccentColor } from "../src/shared/phases.ts";
import type { FieldGuideConfig, HomeAssistant } from "../src/types.ts";
import { type KrautControlFieldGuideCard, waitForTabReady } from "./_field_guide_test_helpers.ts";
import { openEntryMenu } from "./_journal_test_helpers.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalRunSummary,
  makeJournalTimelineItem,
  makeOverviewPayload,
  makeRunEnergy,
  makeRunPayload,
} from "./fixtures/payloads.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

function requireRoot(el: HTMLElement): ShadowRoot {
  const root = el.shadowRoot;
  assert.ok(root !== null, "Expected shadowRoot to be attached");
  return root;
}

describe("propagation phase palette, tile feature, and phase tip helpers", () => {
  it("maps propagation first in PHASE_COLORS, phase_tip visual meta, and climate tile feature (EN & DE)", async () => {
    expect(Object.keys(PHASE_COLORS)[0]).toBe("propagation");
    expect(phaseAccentColor("propagation")).toBe("#14b8a6");
    expect(getPhaseVisualMeta("propagation")).toEqual({ icon: "mdi:content-cut", tone: "veg" });
    expect(phaseIcon("propagation")).toBe("mdi:content-cut");

    for (const [lang, expected] of [
      ["en", "Propagation / cloning · D4"],
      ["de", "Anzucht / Stecklinge · T4"],
    ] as const) {
      const feature = document.createElement(
        "kraut-control-climate-feature",
      ) as KrautControlClimateFeature;
      feature.setConfig({ show_vpd: true, show_phase: true, show_stability: false });
      const hass: HomeAssistant = {
        language: lang,
        locale: { language: lang },
        states: {
          "climate.clone_tent_climate": {
            entity_id: "climate.clone_tent_climate",
            state: "auto",
            attributes: { current_temperature: 25.0, current_humidity: 68 },
          },
          "select.clone_tent_growth_phase": {
            entity_id: "select.clone_tent_growth_phase",
            state: "propagation",
            attributes: {},
          },
          "sensor.clone_tent_phase_day": {
            entity_id: "sensor.clone_tent_phase_day",
            state: "4",
            attributes: {},
          },
        },
        callWS: async <T = unknown>() => ({}) as T,
      };
      feature.hass = hass;
      feature.context = { entity_id: "climate.clone_tent_climate" };
      document.body.appendChild(feature);
      await settle(feature);
      const phasePill = requireRoot(feature).querySelector('[data-metric="phase"]');
      expect(phasePill?.textContent?.trim()).toBe(expected);
      feature.remove();
    }
  });

  it("localizes Start New Run initial phase labels in EN and DE", () => {
    expect(START_NEW_INITIAL_PHASES).toEqual(["propagation", "seedling", "early_veg", "late_veg"]);
    expect(startNewInitialPhaseLabel("propagation", "en")).toBe("Propagation / cloning");
    expect(startNewInitialPhaseLabel("propagation", "de")).toBe("Anzucht / Stecklinge");
    expect(startNewInitialPhaseLabel("early_veg", "de")).toBe("Frühe Vegi");
    expect(createDefaultStartNewDraft()).toEqual({
      runType: "standard",
      initialPhase: "seedling",
      sourceMotherEntryId: "",
      sourceMotherLabel: "",
    });
  });
});

describe("Run Card mother-plant mode, 30-day rolling energy, lineage, and Start New Run form", () => {
  it("keeps standard resting runs free of mother/lineage/cuttings badges and renders them conditionally", async () => {
    const standardPayload = makeRunPayload();
    const stdCard = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Tent 1" },
      hass: createMockHass({ payload: standardPayload }).hass,
    });
    const stdRoot = requireRoot(stdCard);
    expect(stdRoot.querySelector("[data-run-meta-chips]")).toBeNull();
    expect(stdRoot.querySelector("[data-mother-badge]")).toBeNull();
    expect(stdRoot.querySelector("[data-lineage-badge]")).toBeNull();
    expect(stdRoot.querySelector("[data-cuttings-total]")).toBeNull();
    expect(stdRoot.querySelector("[data-mother-mode-note]")).toBeNull();

    const clonePayload = makeRunPayload({
      source_mother_label: "Mother Tent · Northern Lights",
      total_cuttings_taken: 8,
    });
    const cloneCard = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Tent 1" },
      hass: createMockHass({ payload: clonePayload }).hass,
    });
    const cloneRoot = requireRoot(cloneCard);
    expect(cloneRoot.querySelector("[data-mother-badge]")).toBeNull();
    expect(cloneRoot.querySelector("[data-lineage-badge]")?.textContent).toContain(
      "From Mother Tent · Northern Lights",
    );
    expect(cloneRoot.querySelector("[data-cuttings-total]")?.textContent).toContain("8 cuttings");
  });

  it("renders mother-plant mode overview, rolling 30d energy, compact header chips, and retire confirm flow", async () => {
    expect(forecastMethodLabelKey("rolling_30d")).toBe("forecast_method_rolling_30d");

    const motherPayload = makeRunPayload({
      phase: "early_veg",
      phase_label: "Early veg",
      run_type: "mother",
      total_cuttings_taken: 24,
      phase_plan: null,
      harvest_readiness: null,
      energy: makeRunEnergy({
        projected_cost: 13.5,
        projected_cost_low: null,
        projected_cost_high: null,
        projected_total_kwh: 42.2,
        forecast_method: "rolling_30d",
        avg_daily_cost: 0.45,
        assumed_remaining_days: 30,
        warmup_complete: true,
      }),
    });

    expect(availableRunTabs(motherPayload)).toEqual(["overview", "energy"]);

    const mock = createMockHass({ payload: motherPayload });
    const card = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Mother Tent" },
      hass: mock.hass,
    });
    const root = requireRoot(card);

    expect(root.querySelector("[data-mother-badge]")?.textContent).toContain("Mother plant");
    expect(root.querySelector("[data-cuttings-total]")?.textContent).toContain("24 cuttings");
    expect(root.querySelector("[data-mother-mode-note]")?.textContent).toContain(
      "Perpetual vegetative mode",
    );
    expect(root.querySelector('[data-run-tab="plan"]')).toBeNull();
    expect(root.querySelector('[data-lifecycle-action="finish_drying"]')).toBeNull();

    const retireBtn = root.querySelector<HTMLButtonElement>('[data-lifecycle-action="start_new"]');
    assert.ok(retireBtn);
    expect(retireBtn.textContent).toContain("Retire mother");

    // Overview energy teaser displays 30d estimate
    const energyTeaser = root.querySelector('[data-overview-teaser="energy"]');
    expect(energyTeaser?.textContent).toContain("Est. 30 d");

    // Switch to Energy tab and verify rolling 30d tile title, subtext, and tooltip
    const energyTab = root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]');
    assert.ok(energyTab);
    energyTab.click();
    await settle(card);

    const projectedTile = root.querySelector('[data-kpi="projected_cost"]');
    assert.ok(projectedTile);
    expect(projectedTile.textContent).toContain("Est. 30 d");
    expect(projectedTile.textContent).toContain("rolling 30 d");
    expect(projectedTile.getAttribute("title")).toContain("30-day rolling cost model");

    // Switch back to overview, click Retire mother -> verify prompt & confirm service call
    const overviewTab = root.querySelector<HTMLButtonElement>('[data-run-tab="overview"]');
    assert.ok(overviewTab);
    overviewTab.click();
    await settle(card);

    const retireBtn2 = root.querySelector<HTMLButtonElement>('[data-lifecycle-action="start_new"]');
    assert.ok(retireBtn2);
    retireBtn2.click();
    await settle(card);

    const confirmBar = root.querySelector('[data-confirm-action="start_new"]');
    assert.ok(confirmBar);
    expect(confirmBar.textContent).toContain("Archive this mother-plant run");

    const confirmYes = root.querySelector<HTMLButtonElement>('[data-confirm-yes="start_new"]');
    assert.ok(confirmYes);
    confirmYes.click();
    await settle(card);

    expect(mock.serviceCalls.some((c) => c.service === "start_new_run")).toBe(true);

    // Compact mode also renders mother badge & cuttings chip
    const compactCard = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Mother Tent", compact: true },
      hass: createMockHass({ payload: motherPayload }).hass,
    });
    const compactRoot = requireRoot(compactCard);
    expect(compactRoot.querySelector("[data-mother-badge]")).not.toBeNull();
    expect(compactRoot.querySelector("[data-cuttings-total]")?.textContent).toContain(
      "24 cuttings",
    );
  });

  it("supports Start New Run form controls for mother mode, linked mother selection, and custom mother label", async () => {
    const payload = makeRunPayload({
      available_mothers: [
        {
          entry_id: "mother_entry_1",
          growbox: "Mother Box",
          run_id: "run-005",
          display_name: "Kush",
          label: "Mother Box · Kush",
        },
      ],
    });
    const mock = createMockHass({ payload });
    const card = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Tent 1" },
      hass: mock.hass,
    });
    const root = requireRoot(card);

    // Open Start New Run confirm bar
    const startBtn = root.querySelector<HTMLButtonElement>('[data-lifecycle-action="start_new"]');
    assert.ok(startBtn);
    startBtn.click();
    await settle(card);

    const typeSelect = root.querySelector<HTMLSelectElement>('[data-run-type-select="true"]');
    const phaseSelect = root.querySelector<HTMLSelectElement>('[data-initial-phase-select="true"]');
    const motherSelect = root.querySelector<HTMLSelectElement>(
      '[data-source-mother-select="true"]',
    );
    assert.ok(typeSelect && phaseSelect && motherSelect);
    expect(typeSelect.value).toBe("standard");
    expect(phaseSelect.value).toBe("seedling");

    // 1. Switch to mother mode -> initial phase switches to early_veg, source mother controls hide
    typeSelect.value = "mother";
    typeSelect.dispatchEvent(new Event("change"));
    await settle(card);
    expect(phaseSelect.value).toBe("early_veg");
    expect(root.querySelector('[data-source-mother-select="true"]')).toBeNull();
    expect(root.querySelector('[data-source-mother-label-input="true"]')).toBeNull();

    const yesBtn = root.querySelector<HTMLButtonElement>('[data-confirm-yes="start_new"]');
    assert.ok(yesBtn);
    yesBtn.click();
    await settle(card);

    expect(mock.serviceCalls.at(-1)?.service).toBe("start_new_run");
    expect(mock.serviceCalls.at(-1)?.serviceData).toEqual({
      initial_phase: "early_veg",
      run_type: "mother",
    });

    // 2. Re-open, switch to mother then back to standard, pick propagation + linked mother
    startBtn.click();
    await settle(card);
    const typeSelect2 = root.querySelector<HTMLSelectElement>('[data-run-type-select="true"]');
    const phaseSelect2 = root.querySelector<HTMLSelectElement>(
      '[data-initial-phase-select="true"]',
    );
    assert.ok(typeSelect2 && phaseSelect2);
    typeSelect2.value = "mother";
    typeSelect2.dispatchEvent(new Event("change"));
    await settle(card);
    typeSelect2.value = "standard";
    typeSelect2.dispatchEvent(new Event("change"));
    await settle(card);
    expect(phaseSelect2.value).toBe("seedling");

    phaseSelect2.value = "propagation";
    phaseSelect2.dispatchEvent(new Event("change"));
    await settle(card);

    const motherSelect2 = root.querySelector<HTMLSelectElement>(
      '[data-source-mother-select="true"]',
    );
    assert.ok(motherSelect2);
    motherSelect2.value = "mother_entry_1";
    motherSelect2.dispatchEvent(new Event("change"));
    await settle(card);
    // Custom label input hides when a linked mother is chosen
    expect(root.querySelector('[data-source-mother-label-input="true"]')).toBeNull();

    const yesBtn2 = root.querySelector<HTMLButtonElement>('[data-confirm-yes="start_new"]');
    assert.ok(yesBtn2);
    yesBtn2.click();
    await settle(card);

    expect(mock.serviceCalls.at(-1)?.serviceData).toEqual({
      initial_phase: "propagation",
      source_mother_entry_id: "mother_entry_1",
      source_mother_run_id: "run-005",
      source_mother_label: "Mother Box · Kush",
    });

    // 3. Re-open with empty available_mothers and type a custom external source label
    const noMothersPayload = makeRunPayload({ available_mothers: [] });
    const mock3 = createMockHass({ payload: noMothersPayload });
    const card3 = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Tent 1" },
      hass: mock3.hass,
    });
    const root3 = requireRoot(card3);
    const startBtn3 = root3.querySelector<HTMLButtonElement>('[data-lifecycle-action="start_new"]');
    assert.ok(startBtn3);
    startBtn3.click();
    await settle(card3);

    expect(root3.querySelector('[data-source-mother-select="true"]')).toBeNull();
    const customInput = root3.querySelector<HTMLInputElement>(
      '[data-source-mother-label-input="true"]',
    );
    assert.ok(customInput);
    customInput.value = "Friend's Cut · Haze";
    customInput.dispatchEvent(new Event("input"));
    await settle(card3);

    const yesBtn3 = root3.querySelector<HTMLButtonElement>('[data-confirm-yes="start_new"]');
    assert.ok(yesBtn3);
    yesBtn3.click();
    await settle(card3);

    expect(mock3.serviceCalls.at(-1)?.serviceData).toEqual({
      initial_phase: "seedling",
      source_mother_label: "Friend's Cut · Haze",
    });
  });

  it("closes a pending finish_drying confirm if payload transitions to mother mode", async () => {
    const initial = makeRunPayload({ phase: "early_veg" });
    const mock = createMockHass({ payload: initial, subscribe: true });
    const card = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Tent 1" },
      hass: mock.hass,
    });
    const root = requireRoot(card);
    const finishBtn = root.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="finish_drying"]',
    );
    assert.ok(finishBtn);
    finishBtn.click();
    await settle(card);
    expect(root.querySelector('[data-confirm-action="finish_drying"]')).not.toBeNull();

    mock.pushEvent(makeRunPayload({ phase: "early_veg", run_type: "mother", phase_plan: null }));
    await settle(card);
    expect(root.querySelector('[data-confirm-action="finish_drying"]')).toBeNull();
  });
});

describe("Journal Card cuttings tag, contextual count input, timeline chip, and run summary badges", () => {
  it("parses cuttings counts, checks tag helpers, and validates action payloads", async () => {
    expect(tagIcon("cuttings")).toBe("mdi:sprout");
    expect(tagColor("cuttings")).toBe("#43a047");
    expect(hasCuttingsTag(["note", "CUTTINGS"])).toBe(true);
    expect(hasCuttingsTag(["note"])).toBe(false);
    expect(hasCuttingsTag(null)).toBe(false);

    expect(parseOptionalCuttingsCount("")).toEqual({ provided: false, valid: true, value: null });
    expect(parseOptionalCuttingsCount(" 12 ")).toEqual({
      provided: true,
      valid: true,
      value: 12,
    });
    expect(parseOptionalCuttingsCount("1")).toEqual({ provided: true, valid: true, value: 1 });
    expect(parseOptionalCuttingsCount("500")).toEqual({ provided: true, valid: true, value: 500 });
    for (const bad of ["0", "501", "-2", "12.5", "1e2", "abc"]) {
      expect(parseOptionalCuttingsCount(bad)).toEqual({
        provided: true,
        valid: false,
        value: null,
      });
    }

    expect(entryDraftHasContent({ cuttingsCountProvided: true })).toBe(true);

    // classifyPhotoRemoval keeps an entry whose only non-photo content is cuttings_count
    const timeline = [
      makeJournalTimelineItem({
        entry_id: "e-cut",
        content: "",
        title: null,
        tags: ["cuttings"],
        cuttings_count: 10,
        media: [makeJournalMediaItem({ file_path: "snapshots/box/run/cut.jpg" })],
      }),
    ];
    expect(classifyPhotoRemoval(timeline, "e-cut", "snapshots/box/run/cut.jpg")).toBe(
      "delete_keep_entry",
    );

    const callWS = vi.fn(async () => ({ response: { entry: { snapshot_status: "none" } } }));
    const hass: HomeAssistant = {
      language: "en",
      callWS: callWS as unknown as HomeAssistant["callWS"],
    };

    // Valid cuttings-only add_journal_entry
    await addJournalEntryService(hass, "sensor.tent_status", {
      runId: "run-001",
      isArchivedRun: false,
      content: "",
      tags: ["cuttings"],
      noteTimestamp: "",
      photoMode: "none",
      cuttingsCount: 16,
    });
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "add_journal_entry",
        service_data: expect.objectContaining({ cuttings_count: 16 }),
      }),
    );

    // Invalid cuttingsCount throws
    await expect(
      addJournalEntryService(hass, "sensor.tent_status", {
        runId: "run-001",
        isArchivedRun: false,
        content: "Bad",
        tags: ["cuttings"],
        noteTimestamp: "",
        photoMode: "none",
        cuttingsCount: 0,
      }),
    ).rejects.toThrow(/cuttings count/i);

    // updateJournalEntryService sets, rejects invalid, and clears cuttings_count
    const baseDraft: EntryEditDraft = {
      ...createDefaultComposerDraft(),
      entryId: "e-1",
      initialTimestampLocal: "",
      hadTrichomeReading: false,
      hadCuttingsCount: true,
      mediaTimelapseExclusions: {},
      tags: ["cuttings"],
      content: "Updated",
      cuttingsCount: "20",
    };
    await updateJournalEntryService(hass, "sensor.tent_status", "run-001", baseDraft);
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "update_journal_entry",
        service_data: expect.objectContaining({ cuttings_count: 20 }),
      }),
    );

    await expect(
      updateJournalEntryService(hass, "sensor.tent_status", "run-001", {
        ...baseDraft,
        cuttingsCount: "999",
      }),
    ).rejects.toThrow(/cuttings count/i);

    await updateJournalEntryService(hass, "sensor.tent_status", "run-001", {
      ...baseDraft,
      cuttingsCount: "",
    });
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "update_journal_entry",
        service_data: expect.objectContaining({ cuttings_count: null }),
      }),
    );
  });

  it("renders contextual cuttings input, validates, submits, edits, and displays timeline & summary chips", async () => {
    const motherRun = makeJournalRunSummary({
      run_type: "mother",
      source_mother_label: "Original Mom",
      total_cuttings_taken: 18,
    });
    const payload = makeJournalPayload({
      selected_run: motherRun,
      runs: [motherRun],
      preset_tags: [
        { id: "note", label: "Note", icon: "mdi:note-text-outline" },
        { id: "cuttings", label: "Cuttings", icon: "mdi:sprout" },
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "e-cut-1",
          entry_id: "e-cut-1",
          tags: ["cuttings"],
          tag_labels: ["Cuttings"],
          primary_tag: "cuttings",
          primary_icon: "mdi:sprout",
          content: "Took first batch",
          cuttings_count: 18,
        }),
      ],
    });
    const mock = createMockHass({
      payload,
      callWS: (msg) => {
        if (msg.type === "call_service" && msg.service === "add_journal_entry") {
          return { response: { entry: { snapshot_status: "none" } } };
        }
        return payload;
      },
    });
    const card = await mountCard<KrautControlJournalCard>("kraut-control-journal-card", {
      config: { growbox: "Mother Tent" },
      hass: mock.hass,
    });
    const root = requireRoot(card);

    // Run summary chips
    expect(root.querySelector("[data-mother-badge]")?.textContent).toContain("Mother plant");
    expect(root.querySelector("[data-lineage-badge]")?.textContent).toContain(
      "Mother: Original Mom",
    );
    expect(root.querySelector("[data-cuttings-total]")?.textContent).toContain("18 cuttings");

    // Timeline item cuttings badge
    expect(root.querySelector("[data-cuttings-badge]")?.textContent).toContain("18 cuttings");

    // Open composer -> cuttings input is hidden until cuttings tag is selected
    const toggleComposer = root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]');
    assert.ok(toggleComposer);
    toggleComposer.click();
    await settle(card);
    expect(root.querySelector('[data-cuttings-count-input="true"]')).toBeNull();

    // Select cuttings tag -> contextual input appears
    const cuttingsPill = root.querySelector<HTMLButtonElement>('[data-journal-tag="cuttings"]');
    assert.ok(cuttingsPill);
    cuttingsPill.click();
    await settle(card);

    const cuttingsInput = root.querySelector<HTMLInputElement>(
      '[data-cuttings-count-input="true"]',
    );
    assert.ok(cuttingsInput);
    expect(cuttingsInput.getAttribute("aria-invalid")).toBe("false");
    expect(cuttingsInput.getAttribute("aria-describedby")).toBeNull();

    // Invalid value displays error, links aria-describedby, and disables submit
    cuttingsInput.value = "0";
    cuttingsInput.dispatchEvent(new Event("input"));
    await settle(card);
    expect(cuttingsInput.getAttribute("aria-invalid")).toBe("true");
    expect(cuttingsInput.getAttribute("aria-describedby")).toBe("jr-composer-cuttings-err");
    expect(root.querySelector('[data-cuttings-count-err="true"]')).not.toBeNull();
    const submitBtn = root.querySelector<HTMLButtonElement>(
      '#jr-composer-panel button[type="submit"]',
    );
    assert.ok(submitBtn);
    expect(submitBtn.disabled).toBe(true);

    // Valid cuttings-only entry enables submit without note content and submits cuttings_count
    cuttingsInput.value = "12";
    cuttingsInput.dispatchEvent(new Event("input"));
    await settle(card);
    expect(cuttingsInput.getAttribute("aria-invalid")).toBe("false");
    expect(submitBtn.disabled).toBe(false);

    const form = root.querySelector<HTMLFormElement>("#jr-composer-panel");
    assert.ok(form);
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);

    const addCall = mock.wsCalls.find(
      (c) => c.type === "call_service" && c.service === "add_journal_entry",
    );
    assert.ok(addCall);
    expect(addCall.service_data).toEqual(
      expect.objectContaining({
        cuttings_count: 12,
      }),
    );

    // Inline edit on entry with cuttings_count=18 prefills "18" and allows clearing -> cuttings_count: null
    await openEntryMenu(card, "e-cut-1");
    const editBtn = root.querySelector<HTMLButtonElement>('[data-edit-entry="e-cut-1"]');
    assert.ok(editBtn);
    editBtn.click();
    await settle(card);

    const editCuttingsInput = root.querySelector<HTMLInputElement>(
      '[data-cuttings-field="e-cut-1"] [data-cuttings-count-input="true"]',
    );
    assert.ok(editCuttingsInput);
    expect(editCuttingsInput.value).toBe("18");

    editCuttingsInput.value = "";
    editCuttingsInput.dispatchEvent(new Event("input"));
    await settle(card);

    const editForm = root.querySelector<HTMLFormElement>("#jr-edit-form-e-cut-1");
    assert.ok(editForm);
    editForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);

    const updateCall = mock.serviceCalls.find((c) => c.service === "update_journal_entry");
    assert.ok(updateCall);
    expect(updateCall.serviceData).toEqual(
      expect.objectContaining({
        entry_id: "e-cut-1",
        cuttings_count: null,
      }),
    );
  });

  it("untoggling cuttings tag in inline edit hides field, clears save deadlock, and sends cuttings_count: null", async () => {
    const payload = makeJournalPayload({
      preset_tags: [
        { id: "note", label: "Note", icon: "mdi:note-text-outline" },
        { id: "cuttings", label: "Cuttings", icon: "mdi:sprout" },
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "e-cut-2",
          entry_id: "e-cut-2",
          tags: ["cuttings"],
          tag_labels: ["Cuttings"],
          primary_tag: "cuttings",
          primary_icon: "mdi:sprout",
          content: "Mother trim",
          cuttings_count: 1,
        }),
      ],
      selected_run: makeJournalRunSummary({ total_cuttings_taken: 1 }),
    });
    const mock = createMockHass({ payload });
    const card = await mountCard<KrautControlJournalCard>("kraut-control-journal-card", {
      config: { growbox: "Tent 1" },
      hass: mock.hass,
    });
    const root = requireRoot(card);

    // Singular grammar for 1 cutting in both header KPI and timeline badge
    expect(root.querySelector("[data-cuttings-total]")?.textContent).toContain("1 cutting");
    expect(root.querySelector("[data-cuttings-total]")?.textContent).not.toContain("1 cuttings");
    expect(root.querySelector("[data-cuttings-badge]")?.textContent).toContain("1 cutting");
    expect(root.querySelector("[data-cuttings-badge]")?.textContent).not.toContain("1 cuttings");

    await openEntryMenu(card, "e-cut-2");
    root.querySelector<HTMLButtonElement>('[data-edit-entry="e-cut-2"]')?.click();
    await settle(card);

    const editForm = root.querySelector<HTMLFormElement>("#jr-edit-form-e-cut-2");
    assert.ok(editForm);
    const editCuttingsInput = editForm.querySelector<HTMLInputElement>(
      '[data-cuttings-count-input="true"]',
    );
    assert.ok(editCuttingsInput);
    // Enter an invalid cuttings count -> Save button becomes disabled
    editCuttingsInput.value = "0";
    editCuttingsInput.dispatchEvent(new Event("input"));
    await settle(card);
    const saveBtn = editForm.querySelector<HTMLButtonElement>('button[type="submit"]');
    assert.ok(saveBtn);
    expect(saveBtn.disabled).toBe(true);

    // Untoggle the cuttings tag -> field hides, invalid input no longer blocks Save, submits cuttings_count: null
    const cuttingsTagBtn = editForm.querySelector<HTMLButtonElement>('[data-edit-tag="cuttings"]');
    assert.ok(cuttingsTagBtn);
    cuttingsTagBtn.click();
    await settle(card);

    expect(editForm.querySelector('[data-cuttings-field="e-cut-2"]')).toBeNull();
    expect(saveBtn.disabled).toBe(false);

    editForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);

    const updateCall = mock.serviceCalls.find((c) => c.service === "update_journal_entry");
    assert.ok(updateCall);
    expect(updateCall.serviceData).toEqual(
      expect.objectContaining({
        entry_id: "e-cut-2",
        cuttings_count: null,
      }),
    );

    // Direct action guard also clears cuttings_count without throwing when tag is removed
    const callWS = vi.fn(async () => ({}));
    const hass: HomeAssistant = {
      language: "en",
      callWS: callWS as unknown as HomeAssistant["callWS"],
    };
    await updateJournalEntryService(hass, "sensor.tent_status", "run-001", {
      ...createDefaultComposerDraft(),
      entryId: "e-cut-2",
      initialTimestampLocal: "",
      hadTrichomeReading: false,
      hadCuttingsCount: true,
      mediaTimelapseExclusions: {},
      tags: ["note"],
      content: "Kept note",
      cuttingsCount: "invalid-stale",
    });
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "update_journal_entry",
        service_data: expect.objectContaining({ cuttings_count: null }),
      }),
    );
  });

  it("counts cuttings + photo entries as notes in buildMacroTimeline", () => {
    const run = makeJournalRunSummary({
      started_at: "2026-06-01T00:00:00+00:00",
    });
    const phases = [
      {
        phase: "early_veg",
        phase_label: "Early veg",
        started_at: "2026-06-01T00:00:00+00:00",
        ended_at: null,
        duration_days: 5,
      },
    ];
    const timeline = [
      makeJournalTimelineItem({
        id: "cut-photo",
        entry_id: "cut-photo",
        timestamp_utc: "2026-06-03T10:00:00+00:00",
        title: null,
        content: "",
        tags: ["cuttings"],
        cuttings_count: 6,
        media: [makeJournalMediaItem({ file_path: "snapshots/t/r/cut.jpg" })],
      }),
      makeJournalTimelineItem({
        id: "photo-only",
        entry_id: "photo-only",
        timestamp_utc: "2026-06-03T11:00:00+00:00",
        title: null,
        content: "",
        tags: ["photo"],
        cuttings_count: null,
        media: [makeJournalMediaItem({ file_path: "snapshots/t/r/snap.jpg" })],
      }),
    ];
    const macro = buildMacroTimeline(run, phases, [], timeline, Date.parse("2026-06-05T12:00:00Z"));
    expect(macro.days.length).toBe(1);
    expect(macro.days[0].noteCount).toBe(1);
  });

  it("promotes cuttings into primary quick-tags on mother runs and propagation phase only", () => {
    const presetTags = [
      { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      { id: "watering_feeding", label: "Watering / feeding", icon: "mdi:watering-can-outline" },
      { id: "training", label: "Training", icon: "mdi:content-cut" },
      { id: "defoliation", label: "Defoliation", icon: "mdi:leaf-off" },
      { id: "trichome_check", label: "Trichomes", icon: "mdi:magnify" },
      { id: "cuttings", label: "Cuttings", icon: "mdi:sprout" },
      { id: "milestone", label: "Milestone", icon: "mdi:flag" },
    ];

    const stdRun = makeJournalRunSummary({ run_type: "standard", active_phase: "early_flower" });
    const propRun = makeJournalRunSummary({ run_type: "standard", active_phase: "propagation" });
    const motherRun = makeJournalRunSummary({ run_type: "mother", active_phase: "early_veg" });

    expect(shouldPromoteCuttingsTag(stdRun)).toBe(false);
    expect(shouldPromoteCuttingsTag(propRun)).toBe(true);
    expect(shouldPromoteCuttingsTag(motherRun)).toBe(true);
    expect(shouldPromoteCuttingsTag(null)).toBe(false);

    const stdPart = partitionPresetTags(presetTags, [], false, false);
    expect(stdPart.visiblePresets.map((t) => t.id)).toEqual([
      "note",
      "watering_feeding",
      "training",
      "defoliation",
      "trichome_check",
    ]);
    expect(stdPart.hiddenCount).toBe(2);

    const promotedPart = partitionPresetTags(presetTags, [], false, true);
    expect(promotedPart.visiblePresets.map((t) => t.id)).toEqual([
      "note",
      "watering_feeding",
      "training",
      "defoliation",
      "cuttings",
    ]);
    expect(promotedPart.hiddenCount).toBe(2);
  });

  it("edits run_type and source_mother lineage in Journal Edit Run panel and reconciles dropped mothers", async () => {
    expect(
      isMotherRunTypeBlocked(
        makeJournalRunSummary({ status: "active", active_phase: "early_flower" }),
      ),
    ).toBe(true);
    expect(
      isMotherRunTypeBlocked(
        makeJournalRunSummary({ status: "active", active_phase: "early_veg" }),
      ),
    ).toBe(false);
    expect(
      isMotherRunTypeBlocked(
        makeJournalRunSummary({ status: "completed", active_phase: "late_flower" }),
      ),
    ).toBe(false);

    // 1. Active flowering run disables mother option with veg-only hint
    const flowerPayload = makeJournalPayload({
      selected_run: makeJournalRunSummary({ status: "active", active_phase: "early_flower" }),
      available_mothers: [
        {
          entry_id: "mom-1",
          run_id: "run-m1",
          growbox: "Mom Box",
          display_name: "Skunk",
          label: "Mom Box · Skunk",
        },
      ],
    });
    const flowerMock = createMockHass({ payload: flowerPayload });
    const flowerCard = await mountCard<KrautControlJournalCard>("kraut-control-journal-card", {
      config: { growbox: "Tent 1" },
      hass: flowerMock.hass,
    });
    const flowerRoot = requireRoot(flowerCard);
    flowerRoot.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')?.click();
    await settle(flowerCard);

    const flowerTypeSelect = flowerRoot.querySelector<HTMLSelectElement>(
      '[data-edit-run-type="true"]',
    );
    assert.ok(flowerTypeSelect);
    const motherOpt = flowerTypeSelect.querySelector<HTMLOptionElement>('option[value="mother"]');
    assert.ok(motherOpt);
    expect(motherOpt.disabled).toBe(true);
    expect(flowerTypeSelect.getAttribute("aria-describedby")).toBe("jr-meta-run-type-hint");
    expect(flowerRoot.querySelector("#jr-meta-run-type-hint")).not.toBeNull();
    expect(flowerRoot.querySelector("#jr-meta-yield")).not.toBeNull();

    // 2. Active veg run with mothers: toggle run_type, select linked/custom/none, and reconcile disappearance
    const vegPayload = makeJournalPayload({
      selected_run: makeJournalRunSummary({
        status: "active",
        active_phase: "early_veg",
        run_type: "standard",
        source_mother_entry_id: "mom-1",
        source_mother_run_id: "run-m1",
        source_mother_label: "Mom Box · Skunk",
      }),
      available_mothers: [
        {
          entry_id: "mom-1",
          run_id: "run-m1",
          growbox: "Mom Box",
          display_name: "Skunk",
          label: "Mom Box · Skunk",
        },
      ],
    });
    const vegMock = createMockHass({ payload: vegPayload, subscribe: true });
    const vegCard = await mountCard<KrautControlJournalCard>("kraut-control-journal-card", {
      config: { growbox: "Tent 1" },
      hass: vegMock.hass,
    });
    const vegRoot = requireRoot(vegCard);
    vegRoot.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')?.click();
    await settle(vegCard);

    const vegTypeSelect = vegRoot.querySelector<HTMLSelectElement>('[data-edit-run-type="true"]');
    const motherSelect = vegRoot.querySelector<HTMLSelectElement>(
      '[data-edit-source-mother-select="true"]',
    );
    assert.ok(vegTypeSelect && motherSelect);
    expect(motherSelect.value).toBe("mom-1");

    // Push update where mom-1 is no longer in available_mothers -> reconciles linked -> custom preserving label
    vegMock.pushEvent({ ...vegPayload, available_mothers: [] });
    await settle(vegCard);
    expect(vegRoot.querySelector('[data-edit-source-mother-select="true"]')).toBeNull();
    const fallbackCustomInput = vegRoot.querySelector<HTMLInputElement>(
      '[data-edit-source-mother-custom="true"]',
    );
    assert.ok(fallbackCustomInput);
    expect(fallbackCustomInput.value).toBe("Mom Box · Skunk");
    fallbackCustomInput.value = "External Clone";
    fallbackCustomInput.dispatchEvent(new Event("input"));
    await settle(vegCard);

    // Push mothers back -> select custom, linked, then none
    vegMock.pushEvent(vegPayload);
    await settle(vegCard);
    const motherSelect2 = vegRoot.querySelector<HTMLSelectElement>(
      '[data-edit-source-mother-select="true"]',
    );
    assert.ok(motherSelect2);
    expect(motherSelect2.querySelector<HTMLOptionElement>("option[selected]")?.value).toBe(
      "__custom__",
    );
    const customInput2 = vegRoot.querySelector<HTMLInputElement>(
      '[data-edit-source-mother-custom="true"]',
    );
    assert.ok(customInput2);
    expect(customInput2.value).toBe("External Clone");
    expect(
      vegRoot.querySelector('label[for="jr-meta-source-mother-custom"]')?.textContent?.trim(),
    ).toBe("Custom mother name");

    // Pick linked mother then switch to custom (clears linked label), then pick none
    motherSelect2.value = "mom-1";
    motherSelect2.dispatchEvent(new Event("change"));
    await settle(vegCard);
    expect(vegRoot.querySelector('[data-edit-source-mother-custom="true"]')).toBeNull();

    motherSelect2.value = "__custom__";
    motherSelect2.dispatchEvent(new Event("change"));
    await settle(vegCard);
    const customInput3 = vegRoot.querySelector<HTMLInputElement>(
      '[data-edit-source-mother-custom="true"]',
    );
    assert.ok(customInput3);
    expect(customInput3.value).toBe("");
    customInput3.value = "Clone Cut";
    customInput3.dispatchEvent(new Event("input"));
    await settle(vegCard);

    motherSelect2.value = "";
    motherSelect2.dispatchEvent(new Event("change"));
    await settle(vegCard);

    // Switch to mother mode -> harvest-only fields hide
    vegTypeSelect.value = "mother";
    vegTypeSelect.dispatchEvent(new Event("change"));
    await settle(vegCard);
    expect(vegRoot.querySelector("#jr-meta-yield")).toBeNull();
    expect(vegRoot.querySelector("#jr-meta-harvest-day")).toBeNull();
    expect(vegRoot.querySelector("#jr-meta-harvest-slot")).toBeNull();

    // Submit -> forwards run_type: "mother", clears lineage with "", omits harvest-only fields
    const editRunForm = vegRoot.querySelector<HTMLFormElement>("#jr-edit-run-panel");
    assert.ok(editRunForm);
    editRunForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(vegCard);

    const saveCall = vegMock.serviceCalls.find((c) => c.service === "update_run_metadata");
    assert.ok(saveCall);
    expect(saveCall.serviceData).toEqual(
      expect.objectContaining({
        run_type: "mother",
        source_mother_entry_id: "",
        source_mother_run_id: "",
        source_mother_label: "",
      }),
    );
    expect(saveCall.serviceData).not.toHaveProperty("dry_yield_grams");
    expect(saveCall.serviceData).not.toHaveProperty("expected_harvest_day");
    expect(saveCall.serviceData).not.toHaveProperty("harvest_slot_preference");

    // Direct saveRunMetadataService checks linked, custom + 128-char cap
    const callWS = vi.fn(async () => ({}));
    const hass: HomeAssistant = {
      language: "en",
      callWS: callWS as unknown as HomeAssistant["callWS"],
    };
    await saveRunMetadataService(hass, "sensor.tent_status", "run-001", {
      runName: "Run 1",
      cultivar: "",
      breeder: "",
      geneticsType: "photoperiod",
      plantCount: "2",
      substrateNote: "",
      dryYieldGrams: "",
      expectedHarvestDay: "",
      harvestSlotPreference: "any_time",
      runType: "standard",
      initialRunType: "standard",
      sourceMotherMode: "linked",
      sourceMotherEntryId: "mom-1",
      sourceMotherRunId: "run-m1",
      sourceMotherLabel: "A".repeat(150),
      hadSourceMother: false,
    });
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "update_run_metadata",
        service_data: expect.objectContaining({
          source_mother_entry_id: "mom-1",
          source_mother_run_id: "run-m1",
          source_mother_label: "A".repeat(128),
        }),
      }),
    );
    await saveRunMetadataService(hass, "sensor.tent_status", "run-001", {
      runName: "Run 1",
      cultivar: "",
      breeder: "",
      geneticsType: "photoperiod",
      plantCount: "2",
      substrateNote: "",
      dryYieldGrams: "",
      expectedHarvestDay: "",
      harvestSlotPreference: "any_time",
      sourceMotherMode: "custom",
      sourceMotherLabel: "External Cut",
      hadSourceMother: false,
    });
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "update_run_metadata",
        service_data: expect.objectContaining({
          source_mother_entry_id: "",
          source_mother_run_id: "",
          source_mother_label: "External Cut",
        }),
      }),
    );
  });
});

describe("Run Card UX hardening, Overview Card mother badge, and Field Guide propagation/dome fixes", () => {
  it("handles Run Card custom mother select, dynamic reconciliation, focus, singular grammar, and 30d tooltips", async () => {
    const motherOption = {
      entry_id: "mom-1",
      growbox: "Mother Box",
      run_id: "run-m1",
      display_name: "Haze",
      label: "Mother Box · Haze",
    };
    const payload = makeRunPayload({
      source_mother_label: "Mother Box · Haze",
      total_cuttings_taken: 1,
      available_mothers: [motherOption],
    });
    const mock = createMockHass({ payload, subscribe: true });
    const card = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Tent 1" },
      hass: mock.hass,
    });
    const root = requireRoot(card);

    // Singular grammar & kc-chip-truncate on lineage badge
    expect(root.querySelector("[data-cuttings-total]")?.textContent).toContain("1 cutting");
    expect(root.querySelector("[data-cuttings-total]")?.textContent).not.toContain("1 cuttings");
    expect(root.querySelector("[data-lineage-badge] .kc-chip-truncate")).not.toBeNull();

    // Open Start New Run confirm -> phase-neutral copy & focuses #run-start-new-type
    root.querySelector<HTMLButtonElement>('[data-lifecycle-action="start_new"]')?.click();
    await settle(card);
    const confirmBar = root.querySelector('[data-confirm-action="start_new"]');
    assert.ok(confirmBar);
    const confirmText =
      confirmBar.querySelector("#run-confirm-prompt-start_new")?.textContent ?? "";
    expect(confirmText).toContain("Start a fresh grow run in Flower Tent 1?");
    expect(confirmText).not.toContain("Seedling");

    const motherSelect = root.querySelector<HTMLSelectElement>(
      '[data-source-mother-select="true"]',
    );
    assert.ok(motherSelect);
    // Custom input is hidden when "None / from seed" is selected (no duplicate label)
    expect(root.querySelector('[data-source-mother-label-input="true"]')).toBeNull();

    // Select "__custom__" -> reveals input with distinct label
    motherSelect.value = "__custom__";
    motherSelect.dispatchEvent(new Event("change"));
    await settle(card);
    const customInput = root.querySelector<HTMLInputElement>(
      '[data-source-mother-label-input="true"]',
    );
    assert.ok(customInput);
    expect(root.querySelector('label[for="run-start-new-mother-label"]')?.textContent?.trim()).toBe(
      "Custom mother name",
    );

    // Select linked mother, then push payload where that mother disappears -> reconciled to ""
    motherSelect.value = "mom-1";
    motherSelect.dispatchEvent(new Event("change"));
    await settle(card);
    expect(motherSelect.value).toBe("mom-1");

    mock.pushEvent({ ...payload, available_mothers: [] });
    await settle(card);
    // Confirming now must NOT submit stale source_mother_entry_id: "mom-1"
    root.querySelector<HTMLButtonElement>('[data-confirm-yes="start_new"]')?.click();
    await settle(card);
    expect(mock.serviceCalls.at(-1)?.serviceData).toEqual({ initial_phase: "seedling" });

    // Rolling 30d Energy tab uses 30d tooltip and / 30 d kWh hint (EN & DE NBSP)
    const motherDePayload = makeRunPayload({
      run_type: "mother",
      phase: "early_veg",
      phase_plan: null,
      harvest_readiness: null,
      total_cuttings_taken: 1,
      energy: makeRunEnergy({
        projected_cost: 12.0,
        projected_total_kwh: 38.5,
        forecast_method: "rolling_30d",
        avg_daily_cost: 0.4,
        assumed_remaining_days: 30,
        warmup_complete: true,
      }),
    });
    const deCard = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: { growbox: "Mutterzelt" },
      hass: createMockHass({ payload: motherDePayload, language: "de" }).hass,
    });
    const deRoot = requireRoot(deCard);
    expect(deRoot.querySelector("[data-cuttings-total]")?.textContent).toContain("1 Steckling");
    expect(deRoot.querySelector("[data-cuttings-total]")?.textContent).not.toContain(
      "1 Stecklinge",
    );
    deRoot.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')?.click();
    await settle(deCard);
    const deTile = deRoot.querySelector('[data-kpi="projected_cost"]');
    assert.ok(deTile);
    expect(deTile.textContent).toContain("Ca.\u00a030\u00a0T.");
    expect(deTile.getAttribute("title")).toContain("/ 30\u00a0T.");
    expect(deTile.getAttribute("title")).not.toContain("gesamt");
  });

  it("renders compact Mother plant badge on Overview Card only when run_type is mother", async () => {
    const stdCard = await mountCard<KrautControlOverviewCard>("kraut-control-overview-card", {
      config: { growbox: "Tent 1" },
      hass: createMockHass({ payload: makeOverviewPayload() }).hass,
    });
    expect(requireRoot(stdCard).querySelector("[data-mother-badge]")).toBeNull();

    const momCard = await mountCard<KrautControlOverviewCard>("kraut-control-overview-card", {
      config: { growbox: "Mother Tent" },
      hass: createMockHass({ payload: makeOverviewPayload({ run_type: "mother" }) }).hass,
    });
    expect(requireRoot(momCard).querySelector("[data-mother-badge]")?.textContent).toContain(
      "Mother plant",
    );
  });

  it("restores unclipped max RH on dome tents, collapses equal RH bounds, and respects propagation dew spread", async () => {
    // Physics: synced propagation tent passes minDewSpreadC = 0.5 -> ~1.7 °C spread is green (badge-ok)
    const enLocale = JSON.parse(
      readFileSync(
        resolve(process.cwd(), "custom_components/kraut_control/locale/field_guide/en.json"),
        "utf8",
      ),
    ) as FieldGuideLocale;
    const propState = computeCalculatorState(
      {
        airTemp: 25,
        rh: 80,
        leafOffset: -1.0,
        nightTemp: 22,
        roomTemp: 21,
        roomRh: 55,
        dliMode: "ppfd_to_dli",
        ppfd: 160,
        targetDli: 10,
        hours: 18,
        ecVal: 1.0,
        tapEc: 0.4,
        baseEc: 0.2,
        mixLiters: 10,
      },
      enLocale,
      {
        name: "Clone Dome",
        phase: "propagation",
        entities: {},
        targets: {},
      },
    );
    expect(propState.vpdState.cls).toBe("badge-info");
    expect(propState.vpdState.text).toContain("0.3–0.6");
    expect(propState.moldState.cls).toBe("badge-ok");
    expect(propState.moldState.text).toContain("1.5");

    // Field Guide Targets tab with dome tent restores 88% / 75% unclipped max RH, and collapses [68, 68]
    const equalPhase = {
      ...FALLBACK_PHASES[0],
      phase: "propagation",
      target_rh_pct: [68, 68] as [number, number],
      unclipped_rh_pct: [75, 85] as [number, number],
      hard_max_rh_pct: 68,
      unclipped_hard_max_rh_pct: 88,
      akf_rh_cap_active: true,
    };
    const cfg: FieldGuideConfig = {
      language: "en",
      available_locales: ["en"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "targets",
      phases: [equalPhase, ...FALLBACK_PHASES.slice(1)],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        {
          entry_id: "tent-dome",
          name: "Clone Dome",
          phase: "propagation",
          autoflower_hours_on: 18,
          carbon_filter_installed: true,
          propagation_dome_used: true,
          entities: {},
          targets: {},
        },
        {
          entry_id: "tent-capped",
          name: "Capped Tent",
          phase: "propagation",
          autoflower_hours_on: 18,
          carbon_filter_installed: true,
          propagation_dome_used: false,
          entities: {},
          targets: {},
        },
      ],
    };
    const card = await mountCard<KrautControlFieldGuideCard>("kraut-control-field-guide-card", {
      config: cfg,
      hass: createMockHass({ payload: {} }).hass,
    });
    await waitForTabReady(card, { tab: "targets" });
    const root = requireRoot(card);
    // Dome tent active first -> unclipped 75–85% RH (no "*")
    const firstRowDome = root.querySelector("table.targets-phase-table tbody tr");
    expect(firstRowDome?.textContent).toContain("75–85%");
    expect(firstRowDome?.textContent).not.toContain("75–85%*");

    // Switch to Capped Tent -> [68, 68] collapses to "68%*" (never "68–68%*")
    const tentSelect = root.querySelector<HTMLSelectElement>("#sel-tent");
    assert.ok(tentSelect && tentSelect.options.length >= 2);
    tentSelect.value = tentSelect.options[1].value;
    tentSelect.dispatchEvent(new Event("change"));
    await settle(card);
    const firstRowCapped = root.querySelector("table.targets-phase-table tbody tr");
    expect(firstRowCapped?.textContent).toContain("68%*");
    expect(firstRowCapped?.textContent).not.toContain("68–68%");
  });
});
