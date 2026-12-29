/**
 * KrautControl Field Guide tab tests: Diagnostics, Targets, Setup Advisor, Chapters & Glossary, and Settings Finder.
 */

import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import type { FieldGuideLocale } from "../src/cards/field_guide/types.ts";
import type { FieldGuideConfig, HomeAssistant, TentContext } from "../src/types.ts";
import {
  KrautControlFieldGuideCard,
  mustEl,
  waitForTabReady,
} from "./_field_guide_test_helpers.ts";
import { mountCard, settle, waitFor } from "./dom_helper.ts";

test("Kraut-Guide: glossary alphabetical sort, category pills, hyphen/umlaut search, and EC/Night calculator pills", async () => {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
      language: "de",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        {
          entry_id: "t1",
          name: "Box 1",
          phase: "early_flower",
          ai_task_entity: "ai_task.local",
          entities: { status: "sensor.box1_status" },
        },
        {
          entry_id: "t2",
          name: "Box Ohne KI",
          phase: "early_veg",
          entities: { status: "sensor.box2_status" },
        },
      ],
    },
    hass: {
      locale: { language: "de" },
      states: {},
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    },
  });

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Switching to a tent without ai_task_entity in AI Check tab displays friendly setup hint
  mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
  await card.updateComplete;
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.ok(root.textContent?.includes("Box Ohne KI"));
  assert.equal(root.getElementById("form-ai-check"), null);

  mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
  await waitForTabReady(card);
  mustEl<HTMLButtonElement>(root.querySelector('[data-calc="night"]'), "night pill").click();
  await card.updateComplete;
  assert.ok(root.querySelector('[data-calc-panel="night"]'));
  assert.ok(root.querySelector('[data-chart-slot="night"]'));
  mustEl<HTMLButtonElement>(root.querySelector('[data-calc="ec"]'), "ec pill").click();
  await card.updateComplete;
  assert.ok(root.querySelector('[data-calc-panel="ec"]'));
  assert.ok(root.querySelector(".mix-ratio-bar"));

  mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
  await waitForTabReady(card);
  assert.equal(root.querySelectorAll(".chapter-row").length, 16);

  mustEl<HTMLButtonElement>(root.querySelector('[data-hbmode="glossary"]'), "glossary").click();
  await card.updateComplete;
  const termEls = Array.from(root.querySelectorAll<HTMLElement>("[data-glossary-term]"));
  assert.equal(termEls.length, 103);

  const terms = termEls.map((el) => el.getAttribute("data-glossary-term") || "");
  const sortedCopy = [...terms].sort((a, b) =>
    a.localeCompare(b, "de-DE", { sensitivity: "base" }),
  );
  assert.deepEqual(terms, sortedCopy);

  // Hyphen/space-normalized search: "Pre-Dark Purge" finds "Pre-Dark-Purge"
  const searchInput = mustEl<HTMLInputElement>(root.getElementById("in-search"), "#in-search");
  searchInput.value = "Pre-Dark Purge";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.ok(root.querySelector('[data-glossary-term="Pre-Dark-Purge"]'));

  // Umlaut-tolerant search: "Naehrstoffbrand" finds "Nährstoffbrand (Blattspitzen)"
  searchInput.value = "Naehrstoffbrand";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.ok(root.querySelector('[data-glossary-term="Nährstoffbrand (Blattspitzen)"]'));

  searchInput.value = "";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  const catPills = root.querySelectorAll<HTMLButtonElement>("[data-glossary-cat]");
  assert.equal(catPills.length, 8); // "Alle" + 7 categories
  mustEl<HTMLButtonElement>(root.querySelector('[data-glossary-cat="6"]'), "cat 6 pill").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 11);
  assert.ok(
    mustEl(root.querySelector("[data-search-count]"), "count").textContent?.includes("11 / 103"),
  );

  // Switching HA language to EN preserves category index filter
  card.hass = {
    ...(card.hass || { states: {}, callWS: async () => ({}) as never }),
    locale: { language: "en" },
  };
  await settle(card);
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 11);
  assert.ok(root.querySelector('[data-glossary-term="Control Tiers (T0–T4)"]'));
});

function makeFullSetupAdvisorReports() {
  return [
    {
      growbox: "Main Tent",
      setup_stage: "full",
      observed_hours: 96,
      warmup_hours: 72,
      warmup_complete: true,
      i18n: {
        en: {
          setup_stage_label: "Full Autopilot",
          capabilities: [
            {
              subsystem: "exhaust",
              label: "Exhaust",
              tier: "stepped",
              tier_code: "T3",
              tier_label: "Stepped",
              importance: "high",
              importance_label: "● High",
              advisor_status: "bottleneck",
              recommendation_code: "upgrade_fan",
              detail: "3-speed EC fan",
            },
            {
              subsystem: "humidifier",
              label: "Humidifier",
              tier: "on_off",
              tier_code: "T2",
              tier_label: "On / Off",
              importance: "optional",
              importance_label: "○ Optional",
              advisor_status: "",
              detail: "",
            },
            {
              subsystem: "co2",
              label: "",
              tier: "none",
              tier_code: "",
              tier_label: "",
              importance: "not_needed",
              importance_label: "— Not needed",
              advisor_status: "not_needed",
              advisor_status_label: "Skipped for open tent",
              detail: "",
            },
            {
              subsystem: "dehumidifier",
              label: "Dehumidifier",
              tier: "none",
              tier_code: "",
              tier_label: "",
              importance: "situational",
              importance_label: "—",
              advisor_status: "",
              detail: "",
            },
          ],
          recommendations: [
            {
              code: "upgrade_fan",
              priority: "P1",
              title: "PWM Exhaust Controller",
              reason: "Smoother VPD tracking",
            },
            {
              code: "add_humidifier",
              priority: "P2",
              title: "Smart Humidifier",
              reason: "Better seedling RH",
            },
            {
              code: "",
              priority: "P3",
              title: "",
              reason: "",
            },
          ],
        },
      },
    },
    {
      growbox: "Veg Tent",
      setup_stage: "starter",
      observed_hours: 18.5,
      warmup_hours: 72,
      warmup_complete: false,
      i18n: {
        en: {
          setup_stage_label: "Starter",
          capabilities: [
            {
              subsystem: "light",
              label: "Grow Light",
              tier: "variable",
              tier_code: "T4",
              tier_label: "Variable",
              importance: "core",
              importance_label: "★ Core",
              advisor_status: "",
              detail: "Dimmer",
            },
          ],
          recommendations: [],
        },
      },
    },
    {
      growbox: "Dry Box",
      setup_stage: "monitor",
      setup_stage_label: "Monitor Only",
      observed_hours: 120,
      warmup_hours: 0,
      warmup_complete: true,
      capabilities: [
        {
          subsystem: "sensor",
          label: "Temp/RH",
          tier: "passive",
          tier_code: "T1",
          tier_label: "Monitor",
          importance: "core",
          importance_label: "",
          advisor_status: "",
          detail: "BLE sensor",
        },
      ],
      recommendations: [],
    },
  ];
}

describe("Setup Advisor tab rendering and tent scoping", () => {
  test("renders all tiers, priorities, importance icons, stages, warmup progress, safe URLs, scroll-to-rec, and DE fallback", async () => {
    window.sessionStorage?.clear?.();
    const card = await mountCard(KrautControlFieldGuideCard, { settle: false });

    card.setConfig({
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      hardware_recipes_url: "javascript:alert(1)",
      initial_tab: "setup",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [{ entry_id: "t1", name: "Main Tent", phase: "early_flower" }],
      setup_advisor: makeFullSetupAdvisorReports(),
    });
    await waitForTabReady(card);

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.equal(root.querySelectorAll(".setup-report").length, 3);
    assert.ok(root.querySelector('ha-icon[data-imp-icon="high"]'));
    assert.ok(root.querySelector('ha-icon[data-imp-icon="optional"]'));
    assert.ok(root.querySelector('ha-icon[data-imp-icon="not_needed"]'));
    assert.ok(root.querySelector('ha-icon[data-imp-icon="core"]'));
    assert.ok(root.querySelector(".badge-tier-3"));
    assert.ok(root.querySelector(".badge-tier-2"));
    assert.ok(root.querySelector(".badge-warn"));
    assert.ok(root.querySelector(".badge-info"));
    assert.ok(root.querySelector(".badge-soft"));
    assert.ok(root.querySelector(".badge-ok"));
    assert.ok(root.textContent?.includes("Skipped for open tent"));
    assert.ok(root.textContent?.includes("Full Autopilot"));
    assert.ok(root.textContent?.includes("Starter"));
    assert.ok(root.textContent?.includes("Dry Box"));
    // Recommendations sit above the capability table; flat tier legend sits below reports
    const firstReport = mustEl<HTMLElement>(root.querySelector(".setup-report"), ".setup-report");
    const recBox = mustEl<HTMLElement>(
      firstReport.querySelector(".setup-rec-box"),
      ".setup-rec-box",
    );
    const setupTable = mustEl<HTMLElement>(
      firstReport.querySelector(".setup-table"),
      ".setup-table",
    );
    assert.ok(
      Boolean(recBox.compareDocumentPosition(setupTable) & Node.DOCUMENT_POSITION_FOLLOWING),
    );
    const tierLegend = mustEl<HTMLElement>(root.querySelector(".tier-legend"), ".tier-legend");
    assert.ok(
      Boolean(firstReport.compareDocumentPosition(tierLegend) & Node.DOCUMENT_POSITION_FOLLOWING),
    );
    // Warmup progressbar reports percentage cleanly
    const prog = mustEl<HTMLElement>(
      root.querySelector('.setup-warmup-box [role="progressbar"]'),
      "warmup progressbar",
    );
    assert.equal(prog.getAttribute("aria-valuenow"), "26");

    // Non-http hardware_recipes_url must safely fall back to DEFAULT_HARDWARE_RECIPES_URL (never javascript:),
    // while Ch. 00 routes to the in-app Handbook tab.
    const footerLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>(".result-footer a"));
    assert.equal(footerLinks.length, 1);
    assert.ok(footerLinks[0].href.startsWith("https://"));
    assert.ok(footerLinks[0].href.includes("HARDWARE_RECIPES.md"));
    assert.ok(!footerLinks[0].href.startsWith("javascript:"));
    const ch00Btn = mustEl<HTMLButtonElement>(
      root.querySelector('.result-footer button[data-open-chapter="00"]'),
      "in-app ch00 handbook button",
    );
    assert.ok(ch00Btn.querySelector(".setup-link-tail"));

    const recTarget = mustEl<HTMLElement>(
      root.getElementById("rec-0-upgrade_fan"),
      "#rec-0-upgrade_fan",
    );
    let scrolledWith: ScrollIntoViewOptions | boolean | undefined;
    recTarget.scrollIntoView = (arg?: boolean | ScrollIntoViewOptions) => {
      scrolledWith = arg;
    };
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-scroll-rec="rec-0-upgrade_fan"]'),
      "scroll rec button",
    ).click();
    await card.updateComplete;
    assert.deepEqual(scrolledWith, { behavior: "smooth", block: "center" });
    assert.ok(recTarget.classList.contains("is-highlighted"));

    // Switch HA language to DE so report 1 falls back to i18n.en and report 3 falls back to top-level fields
    card.hass = {
      ...(card.hass || { states: {}, callWS: async () => ({}) as never }),
      locale: { language: "de" },
    };
    await settle(card);
    assert.ok(root.textContent?.includes("Full Autopilot"));
    assert.ok(root.textContent?.includes("BLE sensor"));
  });

  test("follows global #sel-tent for multi-tent setups and falls back to all reports when unmatched", async () => {
    window.sessionStorage?.clear?.();
    const card = await mountCard(KrautControlFieldGuideCard, { settle: false });

    // With 2+ tent_contexts, Tab 5 follows the global #sel-tent dropdown
    card.setConfig({
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "setup",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        { entry_id: "t1", name: "Main Tent", phase: "early_flower" },
        { entry_id: "t2", name: "Veg Tent", phase: "early_veg" },
      ],
      setup_advisor: [
        {
          growbox: "Main Tent",
          setup_stage: "precision",
          observed_hours: 96,
          warmup_hours: 72,
          warmup_complete: true,
          capabilities: [],
          recommendations: [
            {
              code: "add_leak_sensor",
              priority: "P0",
              title: "Leak sensor",
              reason: "Flood cutoff",
            },
          ],
        },
        {
          growbox: "Veg Tent",
          setup_stage: "starter",
          observed_hours: 18.5,
          warmup_hours: 72,
          warmup_complete: false,
          capabilities: [],
          recommendations: [],
        },
      ],
    });
    card.hass = {
      locale: { language: "de" },
      states: {},
      callWS: async <T = unknown>() => ({}) as T,
    };
    await waitForTabReady(card);

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.equal(root.querySelectorAll(".setup-report").length, 1);
    assert.ok(root.querySelector(".setup-report-title")?.textContent?.includes("Main Tent"));
    assert.ok(root.textContent?.includes("1 Empfehlung"));
    const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    tentSel.value = "1";
    tentSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".setup-report").length, 1);
    assert.ok(root.querySelector(".setup-report-title")?.textContent?.includes("Veg Tent"));
    assert.ok(root.querySelector(".setup-warmup-box"));

    // Unmatched activeTentName falls back cleanly to all reports
    card.setConfig({
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "setup",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        { entry_id: "t1", name: "Unknown Tent", phase: "early_flower" },
        { entry_id: "t2", name: "Other Tent", phase: "early_veg" },
      ],
      setup_advisor: [
        {
          growbox: "Main Tent",
          setup_stage: "precision",
          observed_hours: 96,
          warmup_hours: 72,
          warmup_complete: true,
          capabilities: [],
          recommendations: [
            { code: "tip_1", priority: "P2", title: "Tip 1", reason: "Reason 1" },
            { code: "tip_2", priority: "P3", title: "Tip 2", reason: "Reason 2" },
          ],
        },
        {
          growbox: "Veg Tent",
          setup_stage: "starter",
          observed_hours: 0,
          warmup_hours: 72,
          warmup_complete: false,
          capabilities: [],
          recommendations: [],
        },
      ],
    });
    await settle(card);
    assert.equal(root.querySelectorAll(".setup-report").length, 2);
    assert.ok(root.querySelector(".setup-rec-box.is-info"));
  });
});

function createTargetsMultiTentFixture(): { config: FieldGuideConfig; hass: HomeAssistant } {
  const tent1: TentContext = {
    entry_id: "t_main",
    name: "Main Tent",
    phase: "early_flower",
    genetics: "photoperiod",
    is_lights_on: true,
    targets: {
      day_temp_c: [24, 26],
      night_temp_c: [19, 21],
      rh_pct: [50, 58],
      max_rh_pct: 60,
      vpd_kpa: [1.1, 1.3],
      dli: [35, 45],
      ppfd: [700, 900],
      dp_spread_c: 3.0,
      hours_on: 12,
    },
    entities: {
      status: "sensor.main_status",
      temp: "sensor.main_temp",
      rh: "sensor.main_rh",
      vpd: "sensor.main_vpd",
      dli: "sensor.main_dli",
      ppfd: "sensor.main_ppfd",
      dp_spread: "sensor.main_dp_spread",
      condensation_risk: "binary_sensor.main_cond",
      zones: [
        {
          name: "Coco Bed",
          substrate: "coco_rockwool",
          vwc: "sensor.z1_vwc",
          ec: "sensor.z1_ec",
          ph: "sensor.z1_ph",
          water_temp: "sensor.z1_water_temp",
        },
      ],
      jars: [{ name: "Jar A", rh: "sensor.jar_a_rh", burp_threshold: 64 }],
    },
  };
  const tent2: TentContext = {
    entry_id: "t_veg",
    name: "Veg Tent",
    phase: "early_veg",
    genetics: "autoflower",
    is_lights_on: true,
    entities: {
      status: "sensor.veg_status",
      temp: "sensor.veg_temp",
      rh: "sensor.veg_rh",
      vpd: "sensor.veg_vpd",
      dli: "sensor.veg_dli",
      ppfd: "sensor.veg_ppfd",
      zones: [
        {
          name: "Soil Pot",
          substrate: "soil",
          vwc: "sensor.z2_vwc",
          ph: "sensor.z2_ph",
        },
      ],
    },
  };

  const config: FieldGuideConfig = {
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    initial_tab: "targets",
    autoflower_hours_on: 20,
    phases: [
      ...FALLBACK_PHASES.map((p) => ({ ...p, akf_rh_cap_active: false })),
      {
        phase: "custom_stage",
        names: { en: "Custom Stage" },
        photoperiod_h: 0,
        day_temp_c: [18, 20],
        night_temp_c: [16, 18],
        target_rh_pct: [55, 60],
        leaf_vpd_kpa: null,
        dli_mol_m2_d: null,
        hard_max_rh_pct: 65,
        ppfd_18h: null,
        ppfd_12h: null,
        dew_point_spread_c: 3.0,
        default_light_pct: 0,
      },
    ],
    substrates: [
      ...FALLBACK_SUBSTRATES,
      {
        substrate: "custom_inert",
        names: {},
        veg_vwc_pct: [40, 50],
        flower_vwc_pct: [35, 45],
        pulse_seconds: 15,
        soak_minutes: 30,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "5.8–6.0", ec_veg: "1.2", ec_flower: "1.2" } },
      },
    ],
    tent_contexts: [tent1, tent2],
    active_entries: [
      {
        name: "Main Tent",
        phase: "early_flower",
        substrates: ["coco_rockwool"],
        deviations: [
          {
            key: "max_rh",
            i18n: {
              en: {
                label: "Max RH",
                configured: "68%",
                recommended: "58%",
                source: "Early Flower",
              },
            },
          },
          {
            key: "empty_dev",
            i18n: {},
          },
        ],
      },
      {
        name: "Veg Tent",
        phase: "early_veg",
        substrates: ["standard_soil"],
        deviations: [],
      },
    ],
  };

  const hass: HomeAssistant = {
    locale: { language: "en" },
    states: {
      "sensor.main_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.main_temp": { state: "25.0", attributes: {} },
      "sensor.main_rh": { state: "64", attributes: {} },
      "sensor.main_vpd": { state: "1.22", attributes: {} },
      "sensor.main_dli": { state: "38.5", attributes: {} },
      "sensor.main_ppfd": { state: "820", attributes: {} },
      "sensor.main_dp_spread": { state: "2.6", attributes: {} },
      "binary_sensor.main_cond": { state: "off", attributes: {} },
      "sensor.z1_vwc": { state: "48.2", attributes: {} },
      "sensor.z1_ec": { state: "1.65", attributes: {} },
      "sensor.z1_ph": { state: "5.9", attributes: {} },
      "sensor.z1_water_temp": { state: "20.1", attributes: {} },
      "sensor.jar_a_rh": { state: "65.0", attributes: {} },
      "sensor.veg_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.veg_temp": { state: "24.5", attributes: {} },
      "sensor.veg_rh": { state: "65", attributes: {} },
      "sensor.veg_vpd": { state: "0.95", attributes: {} },
      "sensor.veg_dli": { state: "22.0", attributes: {} },
      "sensor.veg_ppfd": { state: "450", attributes: {} },
      "sensor.z2_vwc": { state: "55.0", attributes: {} },
      "sensor.z2_ph": { state: "6.4", attributes: {} },
    },
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  return { config, hass };
}

describe("Targets tab multi-tent rendering and interactions", () => {
  test("renders deviations, live inline chips with more-info actions, and collapsible 60/60 checklist", async () => {
    window.sessionStorage?.clear?.();
    const card = await mountCard(KrautControlFieldGuideCard, { settle: false });
    const { config, hass } = createTargetsMultiTentFixture();
    card.setConfig(config);
    card.hass = hass;
    await settle(card);

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    const devBox = mustEl<HTMLElement>(root.querySelector(".deviations-box"), ".deviations-box");
    assert.ok(devBox.textContent?.includes("Main Tent"));
    assert.ok(devBox.textContent?.includes("Max RH"));
    assert.ok(devBox.textContent?.includes("68%"));

    assert.ok(root.textContent?.includes("Main Tent"));
    assert.ok(root.textContent?.includes("Veg Tent"));
    assert.ok(root.textContent?.includes("Coco Bed"));
    assert.ok(root.textContent?.includes("Jar A"));

    // Live RH 64 exceeds max_rh_pct 60 -> badge-danger, and clickable live chips open more-info
    assert.ok(root.querySelector("tr.row-active .live-inline.badge-danger"));
    assert.ok(root.textContent?.includes("1.22 kPa"));
    assert.ok(root.textContent?.includes("820"));
    const openedEntities: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      openedEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });
    mustEl<HTMLButtonElement>(
      root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.main_rh"]'),
      "clickable live RH chip",
    ).click();
    mustEl<HTMLButtonElement>(
      root.querySelector(
        '[data-live-slot="targets-extra"] button[data-entity-id="sensor.jar_a_rh"]',
      ),
      "clickable extra live jar chip",
    ).click();
    assert.deepEqual(openedEntities, ["sensor.main_rh", "sensor.jar_a_rh"]);

    // 60/60 checklist collapses during early_flower, toggles open on click, and stays open across live ticks
    const checklist = mustEl<HTMLDetailsElement>(
      root.querySelector("details.targets-checklist"),
      "60/60 checklist details",
    );
    assert.equal(checklist.open, false);
    mustEl<HTMLElement>(checklist.querySelector("summary"), "checklist summary").click();
    await card.updateComplete;
    assert.equal(checklist.open, true);
    card.hass = {
      ...card.hass,
      states: {
        ...card.hass.states,
        "sensor.main_temp": { state: "25.3", attributes: {} },
      },
    };
    await card.updateComplete;
    assert.equal(checklist.open, true);
  });

  test("switches chart metrics, genetics schedules, tents with live zone updates, and drying checklist auto-open", async () => {
    window.sessionStorage?.clear?.();
    const card = await mountCard(KrautControlFieldGuideCard, { settle: false });
    const { config, hass } = createTargetsMultiTentFixture();
    card.setConfig(config);
    card.hass = hass;
    await settle(card);

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    for (const metric of ["temp", "rh", "dli", "vpd"] as const) {
      const btn = mustEl<HTMLButtonElement>(
        root.querySelector(`[data-chart-metric="${metric}"]`),
        `metric ${metric}`,
      );
      btn.click();
      await card.updateComplete;
      assert.equal(btn.getAttribute("aria-pressed"), "true");
    }

    const autoBtn = mustEl<HTMLButtonElement>(
      root.querySelector('[data-genetics="autoflower"]'),
      "autoflower btn",
    );
    autoBtn.click();
    await card.updateComplete;
    assert.equal(autoBtn.getAttribute("aria-pressed"), "true");
    assert.ok(root.textContent?.includes("20/4"));

    const photoBtn = mustEl<HTMLButtonElement>(
      root.querySelector('[data-genetics="photoperiod"]'),
      "photoperiod btn",
    );
    photoBtn.click();
    await card.updateComplete;
    assert.equal(photoBtn.getAttribute("aria-pressed"), "true");

    // Open checklist manually so switching tents verifies manual override reset
    const checklist = mustEl<HTMLDetailsElement>(
      root.querySelector("details.targets-checklist"),
      "60/60 checklist details",
    );
    mustEl<HTMLElement>(checklist.querySelector("summary"), "checklist summary").click();
    await card.updateComplete;
    assert.equal(checklist.open, true);

    // Switch to tent 2 (which has no explicit targets -> tests fallback target bands on live chips)
    const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    tentSel.value = "1";
    tentSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.ok(root.textContent?.includes("0.95 kPa"));
    assert.ok(root.textContent?.includes("450"));
    // Switching tent resets manual checklist toggle override back to phase-based default (closed in early_veg)
    assert.equal(
      mustEl<HTMLDetailsElement>(root.querySelector("details.targets-checklist"), "checklist").open,
      false,
    );

    // Confirm live-signature diff tracks zone sensors
    card.hass = {
      ...card.hass!,
      states: {
        ...card.hass!.states,
        "sensor.z2_vwc": { state: "59.5", attributes: {} },
      },
    };
    await card.updateComplete;
    assert.ok(root.textContent?.includes("59.5%"));

    card.setConfig({
      language: "en",
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "targets",
      active_phase: "drying",
      active_substrate: "standard_soil",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [],
    });
    await settle(card);
    assert.equal(root.querySelector(".deviations-box"), null);
    assert.ok(root.querySelectorAll("tr.row-active").length >= 2);
    // Drying phase auto-opens and highlights the 60/60 checklist
    const dryingChecklist = mustEl<HTMLDetailsElement>(
      root.querySelector("details.targets-checklist"),
      "drying checklist",
    );
    assert.equal(dryingChecklist.open, true);
    assert.ok(dryingChecklist.classList.contains("is-active"));
  });
});

async function installMinimalLocaleFetchMock(origFetch: typeof fetch): Promise<void> {
  const baseEn = (await (
    await origFetch("/kraut_control_static/field_guide_locale/en.json")
  ).json()) as FieldGuideLocale;
  const minimalLocaleNoZones = {
    ...baseEn,
    decimal_sep: "",
    triage_zones: [],
    chapters: [],
    glossary: [],
    glossary_file: "",
    number_locale: "",
    ui: {
      ...baseEn.ui,
      ai_prompts: {},
      tabs: { ...baseEn.ui.tabs, calculators: "" },
    },
  };
  const minimalLocaleEmptySyms = {
    ...minimalLocaleNoZones,
    triage_zones: [
      { id: "empty_zone", label: "Empty", symptoms: [] },
      {
        id: "plain_zone",
        label: "Plain",
        symptoms: [
          {
            id: "plain_sym",
            label: "Plain Leaf",
            cause: "Plain Cause",
            tag: "Info",
            why: "Because",
            check: ["Step 1"],
            action: "Do something",
            chapter: "01.md",
          },
        ],
      },
    ],
    chapters: [{ num: "01", title: "Basics", file: "01.md" }],
    glossary: [
      { term: "Beta", cat: "Climate", def: "Def B", file: "01.md" },
      { term: "Alpha", cat: "Water", def: "Def A", file: "01.md" },
    ],
  };

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/custom_empty_zones/")) {
      return { ok: true, status: 200, json: async () => minimalLocaleNoZones } as Response;
    }
    if (url.includes("/custom_empty_syms/")) {
      return { ok: true, status: 200, json: async () => minimalLocaleEmptySyms } as Response;
    }
    return origFetch(input);
  }) as typeof fetch;
}

describe("Diagnostics tab triage, live overlays, and minimal locale fallbacks", () => {
  test("switches zones and symptoms, renders live overlays with more-info, and hides AI button when unconfigured", async () => {
    window.sessionStorage?.clear?.();
    const card = await mountCard(KrautControlFieldGuideCard, {
      config: {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        initial_tab: "diagnostics",
        phases: [...FALLBACK_PHASES],
        tent_contexts: [
          {
            entry_id: "diag_t1",
            name: "No-AI Tent",
            phase: "late_flower",
            targets: {
              day_temp_c: [22, 24],
              rh_pct: [45, 50],
              max_rh_pct: 55,
              vpd_kpa: [1.2, 1.4],
            },
            entities: {
              status: "sensor.diag_status",
              temp: "sensor.diag_temp",
              rh: "sensor.diag_rh",
              vpd: "sensor.diag_vpd",
              condensation_risk: "binary_sensor.diag_cond",
            },
          },
        ],
      },
      hass: {
        locale: { language: "en" },
        states: {
          "sensor.diag_status": { state: "optimal", attributes: { is_lights_on: true } },
          "sensor.diag_temp": { state: "23.5", attributes: {} },
          "sensor.diag_rh": { state: "58", attributes: {} },
          "sensor.diag_vpd": { state: "1.25", attributes: {} },
          "binary_sensor.diag_cond": { state: "on", attributes: {} },
        },
        callWS: async <T = unknown>(): Promise<T> => ({}) as T,
      },
    });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    // Without ai_task_entity, "Check with AI" button is hidden
    assert.equal(root.querySelector("[data-ask-ai-symptom]"), null);
    // Zero raw emojis or Unicode arrows in Diagnose tab
    const diagPanel = mustEl<HTMLElement>(root.querySelector(".diag-tab"), ".diag-tab");
    assert.ok(!/[⚡✨→↗]/.test(diagPanel.textContent || ""));
    // Botanical thumbnail and detail SVGs scope <defs> IDs uniquely without collisions
    assert.ok(diagPanel.querySelector(".diag-sym-thumb svg"));
    assert.ok(diagPanel.innerHTML.includes("-thumb-"));

    // Clicking a live telemetry chip dispatches Home Assistant's composed hass-more-info dialog
    const moreInfoIds: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
      if (detail?.entityId) moreInfoIds.push(detail.entityId);
    });
    const liveChipBtn = mustEl<HTMLButtonElement>(
      root.querySelector('[data-live-slot="diag-live"] button.diag-live-chip'),
      "clickable live chip",
    );
    liveChipBtn.click();
    assert.deepEqual(moreInfoIds, ["sensor.diag_vpd"]);

    mustEl<HTMLButtonElement>(root.querySelector('[data-zone="flowers"]'), "flowers zone").click();
    await card.updateComplete;
    assert.equal(
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-zone="flowers"]'),
        "flowers zone",
      ).getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(root.querySelector(".diag-sym-counter")?.textContent?.trim(), "1 / 5");
    const symBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-symptom]"));
    assert.ok(symBtns.length >= 2);
    symBtns[1].click();
    await card.updateComplete;
    assert.equal(symBtns[1].getAttribute("aria-pressed"), "true");
    assert.equal(root.querySelector(".diag-sym-counter")?.textContent?.trim(), "2 / 5");

    mustEl<HTMLButtonElement>(root.querySelector('[data-zone="pests"]'), "pests zone").click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-live-slot="diag-live"]')?.textContent?.includes("23.5"));

    card.remove();
  });

  test("handles empty triage_zones and stripped locale UI fallbacks across all tabs", async () => {
    window.sessionStorage?.clear?.();
    const origFetch = globalThis.fetch;
    try {
      await installMinimalLocaleFetchMock(origFetch);

      const c1 = await mountCard(KrautControlFieldGuideCard, {
        config: {
          language: "en",
          locale_base_url: "/custom_empty_zones",
          phases: [...FALLBACK_PHASES],
          tent_contexts: [
            {
              entry_id: "m1",
              name: "Min Tent",
              phase: "early_veg",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.m1_status" },
            },
            {
              entry_id: "m_no_ai",
              name: "",
              phase: "early_veg",
            },
          ],
          setup_advisor: [{ growbox: "Min Tent", observed_hours: 0, warmup_complete: false }],
        },
        hass: {
          locale: { language: "en" },
          states: { "sensor.m1_status": { state: "optimal", attributes: {} } },
          callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
            if (msg.type === "kraut_control/ai_upload_photo") {
              return {
                media_content_id: "media-source://kraut_control/ai_upload/min_1",
                media_content_type: "image/jpeg",
                bytes: 10,
              } as T;
            }
            return {
              response: {
                camera_attached: false,
                camera_skipped_reason: "disabled",
                user_photos_attached: 1,
                analysis: "Minimal check OK",
              },
            } as T;
          },
        },
      });
      const r1 = mustEl<ShadowRoot>(c1.shadowRoot, "c1 shadowRoot");
      assert.equal(r1.querySelector(".result-box"), null);

      // Exercise AI check fallback strings with stripped ui locale and unnamed non-AI tent
      mustEl<HTMLButtonElement>(r1.getElementById("tab-ai_check"), "c1 ai tab").click();
      await c1.updateComplete;
      assert.equal(r1.querySelector(".ai-chips-row"), null);
      mustEl<HTMLButtonElement>(r1.getElementById("btn-ai-sources"), "c1 sources btn").click();
      await c1.updateComplete;
      mustEl<HTMLInputElement>(
        r1.querySelector('input[data-ai-section="hardware"]'),
        "c1 hw box",
      ).click();
      await c1.updateComplete;
      const c1FileIn = mustEl<HTMLInputElement>(r1.getElementById("in-ai-photos"), "c1 file input");
      const minJpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "min.jpg", {
        type: "image/jpeg",
      });
      Object.defineProperty(c1FileIn, "files", { value: [minJpg], configurable: true });
      c1FileIn.dispatchEvent(new Event("change"));
      await waitFor(() => r1.querySelectorAll(".ai-photo-thumb").length >= 1, c1);
      await c1._runAiCheck();
      await c1.updateComplete;
      assert.ok(r1.querySelector(".ai-result-box")?.textContent?.includes("+1 photo(s)"));
      const c1TentSel = mustEl<HTMLSelectElement>(r1.getElementById("sel-tent"), "c1 tent sel");
      c1TentSel.value = "1";
      c1TentSel.dispatchEvent(new Event("change"));
      await c1.updateComplete;
      assert.ok(r1.textContent?.includes("Growbox"));

      mustEl<HTMLButtonElement>(r1.getElementById("tab-calculators"), "c1 calc tab").click();
      await c1.updateComplete;
      mustEl<HTMLButtonElement>(r1.querySelector('[data-calc="ec"]'), "c1 ec pill").click();
      await c1.updateComplete;
      mustEl<HTMLButtonElement>(r1.getElementById("tab-targets"), "c1 targets tab").click();
      await c1.updateComplete;
      mustEl<HTMLButtonElement>(r1.getElementById("tab-setup"), "c1 setup tab").click();
      await c1.updateComplete;
      mustEl<HTMLButtonElement>(r1.getElementById("tab-chapters"), "c1 chapters tab").click();
      await waitForTabReady(c1);
      assert.ok(r1.querySelector("[data-search-results]")?.textContent?.trim());
      c1.remove();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("handles empty symptom lists, symptoms without confused field, and Ask-AI prompt fallbacks", async () => {
    window.sessionStorage?.clear?.();
    const origFetch = globalThis.fetch;
    try {
      await installMinimalLocaleFetchMock(origFetch);

      const c2 = await mountCard(KrautControlFieldGuideCard, {
        config: {
          language: "en",
          locale_base_url: "/custom_empty_syms",
          phases: [...FALLBACK_PHASES],
          tent_contexts: [
            {
              entry_id: "m2",
              name: "Plain Tent",
              phase: "early_veg",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.m2_status" },
            },
          ],
        },
      });
      const r2 = mustEl<ShadowRoot>(c2.shadowRoot, "c2 shadowRoot");
      // First zone has empty symptoms -> renders nothing
      assert.equal(r2.querySelector(".result-box"), null);

      // Switch to plain_zone (symptom without confused field, and ask-ai button without ai_prompts)
      window.sessionStorage?.setItem(
        "kraut_control_field_guide_state_v1",
        JSON.stringify({ zoneId: "plain_zone", symptomId: "plain_sym" }),
      );
      const c3 = await mountCard(KrautControlFieldGuideCard, {
        config: {
          language: "en",
          locale_base_url: "/custom_empty_syms",
          phases: [...FALLBACK_PHASES],
          tent_contexts: [
            {
              entry_id: "m3",
              name: "Plain Tent",
              phase: "early_veg",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.m3_status" },
            },
          ],
        },
      });
      const r3 = mustEl<ShadowRoot>(c3.shadowRoot, "c3 shadowRoot");
      assert.ok(r3.querySelector(".result-title")?.textContent?.includes("Plain Cause"));
      // Clicking empty_zone pill triggers onSelectZone with empty firstSymptomId fallback
      mustEl<HTMLButtonElement>(
        r3.querySelector('[data-zone="empty_zone"]'),
        "empty_zone pill",
      ).click();
      await c3.updateComplete;
      assert.equal(r3.querySelector(".result-box"), null);
      c2.remove();
      c3.remove();

      // Verify Ask AI button uses buildSymptomPromptText fallback when ai_prompts is undefined
      window.sessionStorage?.setItem(
        "kraut_control_field_guide_state_v1",
        JSON.stringify({ zoneId: "plain_zone", symptomId: "plain_sym" }),
      );
      const c4 = await mountCard(KrautControlFieldGuideCard, {
        config: {
          language: "en",
          locale_base_url: "/custom_empty_syms",
          phases: [...FALLBACK_PHASES],
          tent_contexts: [
            {
              entry_id: "m4",
              name: "Plain Tent",
              phase: "early_veg",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.m4_status" },
            },
          ],
        },
      });
      const r4 = mustEl<ShadowRoot>(c4.shadowRoot, "c4 shadowRoot");
      mustEl<HTMLButtonElement>(r4.querySelector("[data-ask-ai-symptom]"), "ask ai btn").click();
      await c4.updateComplete;
      assert.equal(
        mustEl<HTMLInputElement>(r4.getElementById("in-ai-focus"), "#in-ai-focus").value,
        "Plain Cause (Plain Leaf)",
      );
      // Exercise chapters/glossary fallbacks when optional locale fields are omitted
      mustEl<HTMLButtonElement>(r4.getElementById("tab-chapters"), "c4 chapters tab").click();
      await c4.updateComplete;
      assert.equal(r4.querySelectorAll(".chapter-row").length, 1);
      mustEl<HTMLButtonElement>(
        r4.querySelector('[data-hbmode="glossary"]'),
        "c4 glossary",
      ).click();
      await c4.updateComplete;
      assert.equal(r4.querySelectorAll("[data-glossary-term]").length, 2);
      c4.remove();
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

test("Chapters & Glossary tab switches modes, resets category pills, and handles empty search results", async () => {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "chapters",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [],
    },
  });

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  const searchInput = mustEl<HTMLInputElement>(root.getElementById("in-search"), "#in-search");

  // No raw "↗" arrow symbols anywhere in redesigned Chapters & Glossary markup
  assert.ok(!root.innerHTML.includes("↗"));
  assert.equal(root.querySelector("[data-search-clear]"), null);
  assert.equal(
    root.querySelector('[data-chapter-num="00"] .chapter-icon-wrap ha-icon')?.getAttribute("icon"),
    "mdi:floor-plan",
  );
  assert.equal(
    root.querySelector('[data-chapter-num="02"] .chapter-icon-wrap ha-icon')?.getAttribute("icon"),
    "mdi:sprout-outline",
  );
  assert.equal(
    root.querySelector('[data-chapter-num="04"] .chapter-icon-wrap ha-icon')?.getAttribute("icon"),
    "mdi:thermometer-water",
  );
  assert.equal(
    root.querySelector('[data-chapter-num="10"] .chapter-icon-wrap ha-icon')?.getAttribute("icon"),
    "mdi:scent",
  );
  assert.equal(
    root.querySelector('[data-chapter-num="15"] .chapter-icon-wrap ha-icon')?.getAttribute("icon"),
    "mdi:function-variant",
  );
  // 3-part headings and part filter chips render in Chapters mode
  assert.equal(root.querySelectorAll(".chapter-part-heading").length, 3);
  mustEl<HTMLButtonElement>(root.querySelector('[data-chapter-part="1"]'), "part II chip").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".chapter-row").length, 3);
  assert.equal(root.querySelectorAll(".chapter-part-heading").length, 1);
  mustEl<HTMLButtonElement>(
    root.querySelector('[data-chapter-part="all"]'),
    "all parts chip",
  ).click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".chapter-row").length, 16);
  const legalNote = root.querySelector(".hb-legal-note");
  assert.ok(legalNote?.textContent?.trim(), "renders neutral handbook legal note");

  searchInput.value = "zzznonexistentchapter999";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".chapter-row").length, 0);
  assert.ok(root.querySelector("[data-search-count]")?.textContent?.includes("0 / 16"));
  assert.ok(root.querySelector("[data-search-clear]"));
  assert.ok(root.querySelector("[data-search-reset]"));

  // Empty-state reset in Chapters mode clears search and restores all 16 chapters
  mustEl<HTMLButtonElement>(root.querySelector("[data-search-reset]"), "chapters reset").click();
  await card.updateComplete;
  assert.equal(searchInput.value, "");
  assert.equal(root.querySelectorAll(".chapter-row").length, 16);

  // Search clear button clears query in place
  searchInput.value = "zzznonexistentchapter999";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  mustEl<HTMLButtonElement>(root.querySelector('[data-hbmode="glossary"]'), "glossary btn").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 0);
  assert.ok(root.querySelector("[data-search-count]")?.textContent?.includes("0 / 103"));
  assert.ok(!root.innerHTML.includes("↗"));

  mustEl<HTMLButtonElement>(root.querySelector("[data-search-clear]"), "clear search btn").click();
  await card.updateComplete;
  assert.equal(searchInput.value, "");
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 103);
  // In "All" view, category badges render on rows and precise Ch. NN / Glossary labels appear
  assert.equal(root.querySelectorAll(".hb-cat-badge").length, 103);
  const vpdRow = mustEl<HTMLElement>(
    root.querySelector('[data-glossary-term="Leaf VPD (kPa)"]'),
    "Leaf VPD row",
  );
  assert.ok(vpdRow.querySelector(".glossary-row-link")?.textContent?.includes("Ch. 04"));
  const advisorRow = mustEl<HTMLElement>(
    root.querySelector('[data-glossary-term="Advisor / Shadow Mode"]'),
    "Advisor row",
  );
  assert.ok(advisorRow.querySelector(".glossary-row-link")?.textContent?.includes("Glossary"));

  // Selecting a category hides redundant per-row category badges
  mustEl<HTMLButtonElement>(root.querySelector('[data-glossary-cat="0"]'), "cat 0 pill").click();
  await card.updateComplete;
  assert.ok(root.querySelectorAll("[data-glossary-term]").length < 103);
  assert.equal(root.querySelectorAll(".hb-cat-badge").length, 0);

  // Empty-state reset in Glossary mode clears BOTH search and category filter
  searchInput.value = "zzznomatch";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 0);
  mustEl<HTMLButtonElement>(root.querySelector("[data-search-reset]"), "glossary reset").click();
  await card.updateComplete;
  assert.equal(searchInput.value, "");
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 103);
  assert.equal(root.querySelectorAll(".hb-cat-badge").length, 103);

  // Exercise mobile category strip scroll buttons, scroll event, and scrollIntoView
  const catStrip = mustEl<HTMLElement>(root.querySelector(".glossary-cat-pills"), "cat strip");
  Object.defineProperty(catStrip, "scrollWidth", { value: 900, configurable: true });
  Object.defineProperty(catStrip, "clientWidth", { value: 300, configurable: true });
  let scrollIntoViewCalled = false;
  const cat0Btn = mustEl<HTMLButtonElement>(root.querySelector('[data-glossary-cat="0"]'), "cat0");
  cat0Btn.scrollIntoView = () => {
    scrollIntoViewCalled = true;
  };
  cat0Btn.click();
  await card.updateComplete;
  assert.equal(scrollIntoViewCalled, true);

  let scrollByLeft: number | null = null;
  catStrip.scrollBy = (opts?: ScrollToOptions | number) => {
    scrollByLeft = typeof opts === "number" ? opts : (opts?.left ?? 0);
  };
  mustEl<HTMLButtonElement>(root.querySelector(".hb-cat-scroll-right"), "cat scroll right").click();
  assert.ok(scrollByLeft !== null && scrollByLeft > 0);
  // Also exercise fallback when scrollBy is unavailable
  (catStrip as unknown as { scrollBy?: unknown }).scrollBy = undefined;
  catStrip.scrollLeft = 200;
  mustEl<HTMLButtonElement>(root.querySelector(".hb-cat-scroll-left"), "cat scroll left").click();
  assert.ok(catStrip.scrollLeft < 200);
  catStrip.dispatchEvent(new Event("scroll"));

  mustEl<HTMLButtonElement>(
    root.querySelector('[data-glossary-cat="all"]'),
    "cat all pill",
  ).click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll("[data-glossary-term]").length, 103);

  mustEl<HTMLButtonElement>(root.querySelector('[data-hbmode="chapters"]'), "chapters btn").click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".chapter-row").length, 16);
});

test("My Setup Settings Finder starts collapsed, filters bilingual/multi-token queries, and resets cleanly", async () => {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
      language: "de",
      initial_tab: "setup",
      settings_view_path: "/kraut-control/settings",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      tent_contexts: [
        {
          entry_id: "tent_setup",
          name: "Blütezelt",
          phase: "early_flower",
          genetics: "photoperiod",
          is_lights_on: true,
          targets: {},
          entities: {},
        },
      ],
      setup_advisor: [
        {
          growbox: "Blütezelt",
          setup_stage: "starter",
          observed_hours: 12,
          warmup_hours: 72,
          warmup_complete: false,
          capabilities: [
            {
              subsystem: "exhaust",
              label: "Abluft",
              tier: "variable",
              tier_code: "T4",
              tier_label: "Stufenlos",
              importance: "core",
              importance_label: "Kern",
              detail: "fan.abluft",
            },
          ],
          recommendations: [],
        },
      ],
    },
    hass: {
      language: "de",
      states: {},
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    },
    settle: false,
  });
  await waitForTabReady(card);
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Collapsed by default so My Setup remains compact
  const details = mustEl<HTMLDetailsElement>(root.querySelector(".setup-where-box"), "where box");
  assert.equal(details.open, false);
  assert.ok(
    mustEl(root.querySelector(".setup-where-title"), "where title").textContent?.includes(
      "Wo ist welche Einstellung?",
    ),
  );

  // Expanding opens the full 15-entry map with semantic source badges
  mustEl<HTMLElement>(root.querySelector(".setup-where-summary"), "where summary").click();
  await card.updateComplete;
  assert.equal(details.open, true);
  assert.equal(root.querySelectorAll(".setup-where-item").length, 15);
  assert.equal(
    mustEl(root.querySelector("[data-where-count]"), "where count").textContent?.trim(),
    "15 / 15",
  );
  assert.ok(root.querySelector(".setup-where-source.src-hub"));
  assert.ok(root.querySelector(".setup-where-source.src-live"));
  assert.ok(root.querySelector(".setup-where-source.src-options"));
  assert.ok(root.querySelector(".setup-where-source.src-reconfigure"));
  assert.ok(root.querySelector(".setup-where-source.src-subentry"));
  assert.ok(root.querySelector(".setup-where-source.src-dashboard"));

  // Source filter chip filters to Settings Hub items and toggles back cleanly
  const hubChip = mustEl<HTMLButtonElement>(
    root.querySelector('[data-where-source-filter="settings_hub"]'),
    "settings_hub filter chip",
  );
  hubChip.click();
  await card.updateComplete;
  assert.equal(hubChip.getAttribute("aria-pressed"), "true");
  const hubOnlyCount = root.querySelectorAll(".setup-where-item").length;
  assert.ok(hubOnlyCount >= 3 && hubOnlyCount < 15);
  assert.equal(root.querySelectorAll(".setup-where-source.src-hub").length, hubOnlyCount);
  hubChip.click();
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".setup-where-item").length, 15);

  // Multi-token + English synonym + umlaut-folded lookup
  const searchInput = mustEl<HTMLInputElement>(
    root.getElementById("in-where-search"),
    "#in-where-search",
  );
  searchInput.value = "quiet hours";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  const quietIds = Array.from(root.querySelectorAll<HTMLElement>(".setup-where-item")).map(
    (el) => el.dataset.whereId,
  );
  assert.ok(quietIds.includes("quiet_hours"));
  assert.ok(quietIds.length < 15);
  assert.ok(root.querySelector("[data-where-clear]"));

  // Umlaut folding ("blueten" / "blaetterdach" -> "Blätterdach")
  searchInput.value = "blaetterdach position";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  const placementIds = Array.from(root.querySelectorAll<HTMLElement>(".setup-where-item")).map(
    (el) => el.dataset.whereId,
  );
  assert.deepEqual(placementIds, ["sensors_placement"]);

  // Unmatched query renders empty state + Reset button that restores all items & focus
  searchInput.value = "zzzunmatchedsettingxyz";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".setup-where-item").length, 0);
  assert.equal(
    mustEl(root.querySelector("[data-where-count]"), "where count").textContent?.trim(),
    "0 / 15",
  );
  let focused = false;
  searchInput.focus = () => {
    focused = true;
  };
  mustEl<HTMLButtonElement>(root.querySelector("[data-where-reset]"), "where reset").click();
  await settle(card);
  assert.equal(root.querySelectorAll(".setup-where-item").length, 15);
  assert.equal(searchInput.value, "");
  assert.equal(focused, true);

  // Clear button also resets query
  searchInput.value = "bewaesserung";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".setup-where-item").length, 1);
  mustEl<HTMLButtonElement>(root.querySelector("[data-where-clear]"), "where clear").click();
  await settle(card);
  assert.equal(root.querySelectorAll(".setup-where-item").length, 15);

  // "Open Settings Hub" button inside Settings Finder navigates to the Settings tab
  let navigatedToSettings = false;
  const onLoc = () => {
    navigatedToSettings = window.location.pathname.endsWith("/settings");
  };
  window.addEventListener("location-changed", onLoc);
  try {
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-where-open-hub]"),
      "open settings hub button",
    ).click();
    assert.equal(navigatedToSettings, true);
  } finally {
    window.removeEventListener("location-changed", onLoc);
  }

  // Clicking summary collapses cleanly again
  mustEl<HTMLElement>(root.querySelector(".setup-where-summary"), "where summary").click();
  await card.updateComplete;
  assert.equal(details.open, false);
});

test("Setup Advisor scopes identically named growboxes by entry_id and gates Settings Hub button on admin and path", async () => {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, { settle: false });
  const baseCfg = {
    language: "en",
    initial_tab: "setup" as const,
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    tent_contexts: [
      {
        entry_id: "entry_alpha",
        name: "Growbox",
        phase: "early_veg",
        genetics: "photoperiod",
        is_lights_on: true,
      },
      {
        entry_id: "entry_beta",
        name: "Growbox",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
      },
    ],
    setup_advisor: [
      {
        entry_id: "entry_alpha",
        growbox: "Growbox",
        setup_stage: "starter",
        observed_hours: 10,
        warmup_hours: 72,
        warmup_complete: false,
        i18n: {
          en: {
            setup_stage_label: "Starter Alpha",
            capabilities: [
              {
                subsystem: "exhaust",
                label: "Exhaust",
                tier: "on_off",
                tier_code: "T2",
                tier_label: "On/Off",
                importance: "core",
                importance_label: "Core",
                detail: "switch.alpha_fan",
              },
            ],
            recommendations: [],
          },
        },
      },
      {
        entry_id: "entry_beta",
        growbox: "Growbox",
        setup_stage: "full",
        observed_hours: 120,
        warmup_hours: 72,
        warmup_complete: true,
        i18n: {
          en: {
            setup_stage_label: "Full Beta",
            capabilities: [
              {
                subsystem: "exhaust",
                label: "Exhaust",
                tier: "variable",
                tier_code: "T4",
                tier_label: "Variable",
                importance: "core",
                importance_label: "Core",
                detail: "fan.beta_ec",
              },
            ],
            recommendations: [],
          },
        },
      },
    ],
  };

  // 1) Admin without settings_view_path -> no Open Settings Hub button
  card.setConfig(baseCfg);
  card.hass = {
    language: "en",
    user: { is_admin: true },
    states: {},
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  await waitForTabReady(card);
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  assert.equal(root.querySelectorAll(".setup-report").length, 1);
  assert.ok(root.textContent?.includes("Starter Alpha"));
  assert.ok(!root.textContent?.includes("Full Beta"));
  mustEl<HTMLElement>(root.querySelector(".setup-where-summary"), "where summary").click();
  await card.updateComplete;
  assert.equal(root.querySelector("[data-where-open-hub]"), null);

  // Switch #sel-tent to second identically-named Growbox -> entry_beta report renders
  const selTent = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  selTent.value = "1";
  selTent.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.ok(root.textContent?.includes("Full Beta"));
  assert.ok(!root.textContent?.includes("Starter Alpha"));

  // 2) Non-admin WITH settings_view_path -> button still hidden
  card.setConfig({ ...baseCfg, settings_view_path: "/kraut-control/settings" });
  card.hass = {
    language: "en",
    user: { is_admin: false },
    states: {},
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  await card.updateComplete;
  assert.equal(root.querySelector("[data-where-open-hub]"), null);

  // 3) Admin WITH settings_view_path -> button renders and navigates to configured path
  card.hass = {
    language: "en",
    user: { is_admin: true },
    states: {},
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  await card.updateComplete;
  const hubBtn = mustEl<HTMLButtonElement>(
    root.querySelector("[data-where-open-hub]"),
    "open settings hub button",
  );
  let targetPathname = "";
  const onLoc = () => {
    targetPathname = window.location.pathname;
  };
  window.addEventListener("location-changed", onLoc);
  try {
    hubBtn.click();
    assert.equal(targetPathname, "/kraut-control/settings");
  } finally {
    window.removeEventListener("location-changed", onLoc);
  }
});

test("Targets tab switches autoflower hours, AKF RH cap, and deviations per focused tent", async () => {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, { settle: false });
  card.setConfig({
    language: "en",
    initial_tab: "targets",
    available_locales: ["en", "de"],
    locale_base_url: "/kraut_control_static/field_guide_locale",
    phases: FALLBACK_PHASES.map((p) => ({ ...p })),
    substrates: FALLBACK_SUBSTRATES.map((s) => ({ ...s })),
    tent_contexts: [
      {
        entry_id: "tent_akf_20h",
        name: "Auto Tent",
        phase: "seedling",
        genetics: "autoflower",
        autoflower_hours_on: 20,
        carbon_filter_installed: true,
        propagation_dome_used: false,
        substrates: ["coco_rockwool"],
        is_lights_on: true,
      },
      {
        entry_id: "tent_dome_18h",
        name: "Clone Dome Tent",
        phase: "seedling",
        genetics: "autoflower",
        autoflower_hours_on: 18,
        carbon_filter_installed: false,
        propagation_dome_used: true,
        substrates: ["standard_soil"],
        is_lights_on: true,
      },
    ],
    active_entries: [
      {
        entry_id: "tent_akf_20h",
        name: "Auto Tent",
        phase: "seedling",
        substrates: ["coco_rockwool"],
        deviations: [
          {
            key: "photoperiod",
            i18n: {
              en: {
                label: "Photoperiod",
                configured: "20/4",
                recommended: "18/6",
                source: "Autoflower option",
              },
            },
          },
        ],
      },
      {
        entry_id: "tent_dome_18h",
        name: "Clone Dome Tent",
        phase: "seedling",
        substrates: ["standard_soil"],
        deviations: [
          {
            key: "day_temp",
            i18n: {
              en: {
                label: "Day Temp",
                configured: "26–27 °C",
                recommended: "24–25 °C",
                source: "Custom recipe",
              },
            },
          },
        ],
      },
    ],
  });
  card.hass = {
    language: "en",
    states: {},
    callWS: async <T = unknown>(): Promise<T> => ({}) as T,
  };
  await waitForTabReady(card);
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Tent 1: 20/4 autoflower schedule, AKF RH cap active (65–68%*), and Auto Tent deviation only
  const autoBtn = mustEl<HTMLButtonElement>(
    root.querySelector('[data-genetics="autoflower"]'),
    "autoflower button",
  );
  assert.ok(autoBtn.textContent?.includes("20/4"));
  assert.ok(root.querySelector(".targets-akf-note"));
  assert.ok(root.textContent?.includes("65–68%*"));
  const devBox1 = mustEl<HTMLElement>(root.querySelector(".deviations-box"), "deviations tent 1");
  assert.ok(devBox1.textContent?.includes("Auto Tent"));
  assert.ok(devBox1.textContent?.includes("20/4"));
  assert.ok(!devBox1.textContent?.includes("Clone Dome Tent"));

  // Switch #sel-tent to Tent 2 -> 18/6 schedule, uncapped 65–72% (no AKF note), Clone Dome deviation only
  const selTent = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  selTent.value = "1";
  selTent.dispatchEvent(new Event("change"));
  await card.updateComplete;
  const autoBtn2 = mustEl<HTMLButtonElement>(
    root.querySelector('[data-genetics="autoflower"]'),
    "autoflower button tent 2",
  );
  assert.ok(autoBtn2.textContent?.includes("18/6"));
  assert.equal(root.querySelector(".targets-akf-note"), null);
  assert.ok(root.textContent?.includes("65–72%"));
  const devBox2 = mustEl<HTMLElement>(root.querySelector(".deviations-box"), "deviations tent 2");
  assert.ok(devBox2.textContent?.includes("Clone Dome Tent"));
  assert.ok(devBox2.textContent?.includes("26–27 °C"));
  assert.ok(!devBox2.textContent?.includes("Auto Tent"));
});

test("Targets syncs live phase switches into multi-tent active_entries, Diagnostics wraps search listitems with Escape/focus return, and Setup names progressbar cleanly", async () => {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
      language: "en",
      initial_tab: "targets",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        {
          entry_id: "sync_1",
          name: "Tent Alpha",
          phase: "early_flower",
          entities: { phase: "select.alpha_phase", temp: "sensor.alpha_temp" },
        },
        {
          entry_id: "sync_2",
          name: "Tent Beta",
          phase: "drying",
          entities: { phase: "select.beta_phase" },
        },
      ],
      active_entries: [
        { entry_id: "sync_1", name: "Tent Alpha", phase: "early_flower", substrates: [] },
        { entry_id: "sync_2", name: "Tent Beta", phase: "drying", substrates: [] },
      ],
      setup_advisor: [
        {
          entry_id: "sync_1",
          growbox: "Tent Alpha",
          setup_stage: "starter",
          observed_hours: 18,
          warmup_hours: 72,
          warmup_complete: false,
          i18n: { en: { setup_stage_label: "Starter", capabilities: [], recommendations: [] } },
        },
      ],
    },
    hass: {
      language: "en",
      states: {
        "select.alpha_phase": { state: "late_flower" },
        "sensor.alpha_temp": { state: "23.0" },
        "select.beta_phase": { state: "drying" },
      },
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    },
    settle: false,
  });
  await waitForTabReady(card);
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Tent Alpha switched live from early_flower -> late_flower: Active badge & live chip share Late flower row
  const activeRows = Array.from(root.querySelectorAll(".targets-phase-table tbody tr.row-active"));
  const alphaRow = activeRows.find((r) => r.textContent?.includes("Tent Alpha"));
  assert.ok(alphaRow?.textContent?.includes("Late flower"));
  assert.ok(alphaRow?.textContent?.includes("23.0 °C"));
  assert.equal(
    activeRows.some((r) => r.textContent?.includes("Early / mid flower")),
    false,
  );

  // Diagnostics search wraps <button> inside [role="listitem"], clears on Escape, and returns focus on Clear
  mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
  await waitForTabReady(card);
  const diagInput = mustEl<HTMLInputElement>(
    root.getElementById("in-diag-search"),
    "#in-diag-search",
  );
  diagInput.value = "yellow";
  diagInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelector('button[role="listitem"]'), null);
  assert.ok(root.querySelector('[role="listitem"] > button.diag-search-hit'));

  let diagFocused = false;
  diagInput.focus = () => {
    diagFocused = true;
  };
  mustEl<HTMLElement>(root.querySelector(".diag-search-block"), ".diag-search-block").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await settle(card);
  assert.equal(diagInput.value, "");
  assert.equal(diagFocused, true);

  // Setup progressbar has accessible name & valuetext; generic .tier-legend div has no aria-label
  mustEl<HTMLButtonElement>(root.getElementById("tab-setup"), "#tab-setup").click();
  await waitForTabReady(card);
  const pb = mustEl<HTMLElement>(root.querySelector('[role="progressbar"]'), "warmup progressbar");
  assert.ok(pb.getAttribute("aria-label"));
  assert.ok(pb.getAttribute("aria-valuetext")?.includes("25%"));
  assert.equal(root.querySelector(".tier-legend")?.getAttribute("aria-label"), null);
});

test("Targets tab keeps disabled manual axes neutral (badge-soft) while P1 max_rh_pct still flags danger", async () => {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
      language: "en",
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "targets",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        {
          entry_id: "manual_vpd",
          name: "Manual VPD Tent",
          phase: "late_flower",
          genetics: "photoperiod",
          is_lights_on: true,
          targets: {
            day_temp_c: null,
            night_temp_c: null,
            rh_pct: null,
            max_rh_pct: 68,
            vpd_kpa: [1.0, 1.2],
          },
          entities: {
            status: "sensor.mv_status",
            temp: "sensor.mv_temp",
            rh: "sensor.mv_rh",
            vpd: "sensor.mv_vpd",
          },
        },
      ],
    },
    hass: {
      locale: { language: "en" },
      states: {
        "sensor.mv_status": { state: "optimal", attributes: { is_lights_on: true } },
        // Floating 29 °C (well above late_flower 24 °C) must stay neutral badge-soft, not danger!
        "sensor.mv_temp": { state: "29.0", attributes: {} },
        // 72% RH exceeds P1 max_rh_pct 68 -> must still flag badge-danger!
        "sensor.mv_rh": { state: "72", attributes: {} },
        "sensor.mv_vpd": { state: "1.10", attributes: {} },
      },
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
    },
  });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  const tempChip = mustEl<HTMLElement>(
    root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.mv_temp"]'),
    "temp chip",
  );
  const rhChip = mustEl<HTMLElement>(
    root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.mv_rh"]'),
    "rh chip",
  );
  const vpdChip = mustEl<HTMLElement>(
    root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.mv_vpd"]'),
    "vpd chip",
  );
  assert.ok(tempChip.classList.contains("badge-soft"));
  assert.ok(rhChip.classList.contains("badge-danger"));
  assert.ok(vpdChip.classList.contains("badge-ok"));
  // Canopy Live RH formats with 1 decimal and metric cells use aligned .targets-cell-inner stack
  assert.ok(rhChip.textContent?.includes("72.0%"));
  assert.ok(
    root.querySelectorAll("tr.row-active td.targets-cell-metric .targets-cell-inner").length === 5,
  );

  // German locale formats canopy Live RH with 1 decimal + DIN 5008 non-breaking space
  card.hass = { ...card.hass!, locale: { language: "de" } };
  await settle(card);
  const deRhChip = mustEl<HTMLElement>(
    root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.mv_rh"]'),
    "de rh chip",
  );
  assert.ok(deRhChip.textContent?.includes("72,0\u00a0%"));

  // Diagnostics leaf schematics use recessed surface token instead of raw secondary-background-color
  mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
  await waitForTabReady(card);
  const symptomSvg = mustEl<SVGElement>(root.querySelector(".symptom-svg"), ".symptom-svg");
  assert.ok(symptomSvg.outerHTML.includes("var(--kc-surface-recessed"));
  assert.ok(!symptomSvg.outerHTML.includes("var(--secondary-background-color"));
});
