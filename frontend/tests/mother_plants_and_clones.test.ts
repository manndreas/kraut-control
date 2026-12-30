import assert from "node:assert/strict";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addJournalEntryService, updateJournalEntryService } from "../src/cards/journal/actions.ts";
import {
  classifyPhotoRemoval,
  createDefaultComposerDraft,
  type EntryEditDraft,
  entryDraftHasContent,
  hasCuttingsTag,
  parseOptionalCuttingsCount,
  tagColor,
  tagIcon,
} from "../src/cards/journal/formatters.ts";
import type { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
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
import type { HomeAssistant } from "../src/types.ts";
import { openEntryMenu } from "./_journal_test_helpers.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalRunSummary,
  makeJournalTimelineItem,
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
      ["en", "Propagation / clones · D4"],
      ["de", "Stecklinge / Bewurzelung · T4"],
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
});
