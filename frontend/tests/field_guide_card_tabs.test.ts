/**
 * KrautControl Field Guide tab tests: Diagnostics, Targets, Setup Advisor, Chapters & Glossary, and Settings Finder.
 */

import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import { consumeSettingsHandoff, requestFieldGuideDeepLink } from "../src/shared/nav_handoff.ts";
import type { FieldGuideConfig, HomeAssistant, TentContext } from "../src/types.ts";
import {
  KrautControlFieldGuideCard,
  mustEl,
  waitForTabReady,
} from "./_field_guide_test_helpers.ts";
import { createMockHass, loadFieldGuideLocale, mountCard, settle, waitFor } from "./dom_helper.ts";

function mustHass(card: KrautControlFieldGuideCard): HomeAssistant {
  assert.ok(card.hass, "Expected card.hass to be assigned");
  return card.hass;
}

function extractMoreInfoEntityId(ev: Event): string | null {
  if (!(ev instanceof CustomEvent)) return null;
  const detail: unknown = ev.detail;
  if (!detail || typeof detail !== "object" || !("entityId" in detail)) return null;
  return typeof detail.entityId === "string" ? detail.entityId : null;
}

/** Run a navigation action while capturing `location-changed` and restoring `window.location`. */
function captureLocationNavigation(action: () => void): { navigated: boolean; pathname: string } {
  const prevUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  let navigated = false;
  let pathname = "";
  const onLoc = (): void => {
    navigated = true;
    pathname = window.location.pathname;
  };
  window.addEventListener("location-changed", onLoc);
  try {
    action();
    return { navigated, pathname };
  } finally {
    window.removeEventListener("location-changed", onLoc);
    window.history.replaceState(null, "", prevUrl);
  }
}

test("Kraut-Guide: glossary alphabetical sort, category pills, hyphen/umlaut search, and EC/Night calculator pills", async () => {
  const { hass } = createMockHass({ language: "de" });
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
    hass,
    settle: false,
  });
  await waitForTabReady(card, { tab: "diagnostics" });

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Switching to a tent without ai_task_entity in AI Check tab displays friendly setup hint
  mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
  await waitForTabReady(card, { tab: "ai_check" });
  mustEl<HTMLFormElement>(root.getElementById("form-ai-check"), "#form-ai-check for Box 1");
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await card.updateComplete;
  const aiPanel = mustEl<HTMLElement>(root.getElementById("panel-ai_check"), "#panel-ai_check");
  assert.ok(aiPanel.textContent?.includes("Box Ohne KI"));
  assert.equal(root.getElementById("form-ai-check"), null);

  mustEl<HTMLButtonElement>(root.getElementById("tab-calculators"), "#tab-calculators").click();
  await waitForTabReady(card, { tab: "calculators" });
  const nightPill = mustEl<HTMLButtonElement>(
    root.querySelector('[data-calc="night"]'),
    "night pill",
  );
  nightPill.click();
  await card.updateComplete;
  assert.equal(nightPill.getAttribute("aria-pressed"), "true");
  assert.ok(root.querySelector('[data-calc-panel="night"]'));
  assert.ok(root.querySelector('[data-chart-slot="night"] svg'));
  const ecPill = mustEl<HTMLButtonElement>(root.querySelector('[data-calc="ec"]'), "ec pill");
  ecPill.click();
  await card.updateComplete;
  assert.equal(ecPill.getAttribute("aria-pressed"), "true");
  assert.ok(root.querySelector('[data-calc-panel="ec"]'));
  assert.ok(root.querySelector(".mix-ratio-bar"));

  mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
  await waitForTabReady(card, { tab: "chapters" });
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
  assert.equal(root.querySelector('[data-glossary-term="Control Tiers (T0–T4)"]'), null);
  assert.ok(
    mustEl(root.querySelector("[data-search-count]"), "count").textContent?.includes("11 / 103"),
  );

  // Switching HA language to EN preserves category index filter and re-sorts in EN
  card.hass = { ...mustHass(card), language: "en", locale: { language: "en" } };
  await settle(card);
  const enTermEls = Array.from(root.querySelectorAll<HTMLElement>("[data-glossary-term]"));
  assert.equal(enTermEls.length, 11);
  assert.ok(root.querySelector('[data-glossary-term="Control Tiers (T0–T4)"]'));
  const enTerms = enTermEls.map((el) => el.getAttribute("data-glossary-term") || "");
  const enSorted = [...enTerms].sort((a, b) =>
    a.localeCompare(b, "en-US", { sensitivity: "base" }),
  );
  assert.deepEqual(enTerms, enSorted);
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
    await waitForTabReady(card, { tab: "setup" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.equal(root.querySelectorAll(".setup-report").length, 3);
    assert.ok(root.querySelector('ha-icon[data-imp-icon="high"]'));
    assert.ok(root.querySelector('ha-icon[data-imp-icon="optional"]'));
    assert.ok(root.querySelector('ha-icon[data-imp-icon="not_needed"]'));
    assert.ok(root.querySelector('ha-icon[data-imp-icon="situational"]'));
    assert.ok(root.querySelector('ha-icon[data-imp-icon="core"]'));
    assert.ok(root.querySelector(".badge-tier-4"));
    assert.ok(root.querySelector(".badge-tier-3"));
    assert.ok(root.querySelector(".badge-tier-2"));
    assert.ok(root.querySelector(".badge-tier-1"));
    assert.ok(root.querySelector(".badge-tier-0"));
    assert.ok(root.querySelector(".badge-warn"));
    assert.ok(root.querySelector(".badge-info"));
    assert.ok(root.querySelector(".badge-soft"));
    assert.ok(root.querySelector(".badge-ok"));
    assert.ok(root.textContent?.includes("Skipped for open tent"));
    assert.ok(root.textContent?.includes("Full Autopilot"));
    assert.ok(root.textContent?.includes("Starter"));
    assert.ok(root.textContent?.includes("Dry Box"));
    // Empty capability label falls back to subsystem key, empty rec code gets positional fallback ID,
    // and Dry Box with warmup complete & zero recs shows covered banner
    const subNames = Array.from(root.querySelectorAll<HTMLElement>(".setup-sub-name")).map((el) =>
      el.textContent?.trim(),
    );
    assert.ok(subNames.includes("co2"));
    mustEl<HTMLElement>(root.getElementById("rec-0-item-2"), "fallback rec ID");
    const okBanner = mustEl<HTMLElement>(root.querySelector(".setup-ok-box"), ".setup-ok-box");
    assert.ok(okBanner.textContent?.includes("120"));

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
    // Warmup progressbar reports percentage and formatted stat cleanly
    const prog = mustEl<HTMLElement>(
      root.querySelector('.setup-warmup-box [role="progressbar"]'),
      "warmup progressbar",
    );
    assert.equal(prog.getAttribute("aria-valuenow"), "26");
    assert.equal(prog.getAttribute("aria-valuetext"), "18.5 / 72 h (26%)");

    // Non-http hardware_recipes_url must safely fall back to DEFAULT_HARDWARE_RECIPES_URL (never javascript:),
    // while Ch. 00 routes to the in-app Handbook tab.
    const footerLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>(".result-footer a"));
    assert.equal(footerLinks.length, 1);
    const footerUrl = new URL(footerLinks[0].href);
    assert.equal(footerUrl.protocol, "https:");
    assert.ok(footerUrl.pathname.endsWith("/HARDWARE_RECIPES.md"));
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
    assert.equal(recTarget.getAttribute("tabindex"), "-1");
    assert.equal(root.activeElement, recTarget);

    // Switch HA language to DE so report 1 falls back to i18n.en, report 3 falls back to top-level fields,
    // and warmup telemetry formats with German DIN 5008 decimal comma & non-breaking spaces
    card.hass = createMockHass({ locale: { language: "de" } }).hass;
    await settle(card);
    assert.ok(root.textContent?.includes("Full Autopilot"));
    assert.ok(root.textContent?.includes("BLE sensor"));
    const deProg = mustEl<HTMLElement>(
      root.querySelector('.setup-warmup-box [role="progressbar"]'),
      "DE warmup progressbar",
    );
    assert.equal(deProg.getAttribute("aria-valuetext"), "18,5 / 72\u00a0Std. (26\u00a0%)");

    // Clicking the in-app Ch. 00 footer button opens the Handbook tab on Chapter 00
    mustEl<HTMLButtonElement>(
      root.querySelector('.result-footer button[data-open-chapter="00"]'),
      "in-app ch00 handbook button",
    ).click();
    await waitForTabReady(card, { tab: "chapters" });
    assert.ok(root.querySelector('[data-chapter-num="00"]'));
  });

  test("follows global #sel-tent for multi-tent setups and falls back to all reports when unmatched", async () => {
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
    card.hass = createMockHass({ locale: { language: "de" } }).hass;
    await waitForTabReady(card, { tab: "setup" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    assert.equal(root.querySelectorAll(".setup-report").length, 1);
    assert.ok(root.querySelector(".setup-report-title")?.textContent?.includes("Main Tent"));
    assert.ok(root.querySelector(".setup-rec-box.is-danger"));
    assert.ok(root.querySelector(".setup-prio-badge.badge-danger"));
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
    assert.ok(root.textContent?.includes("2 Empfehlungen"));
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

  const { hass } = createMockHass({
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
  });
  return { config, hass };
}

describe("Targets tab multi-tent rendering and interactions", () => {
  test("renders deviations, live inline chips with more-info actions, and collapsible 60/60 checklist", async () => {
    const card = await mountCard(KrautControlFieldGuideCard, { settle: false });
    const { config, hass } = createTargetsMultiTentFixture();
    card.setConfig(config);
    card.hass = hass;
    await waitForTabReady(card, { tab: "targets" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
    const devBox = mustEl<HTMLElement>(root.querySelector(".deviations-box"), ".deviations-box");
    assert.ok(devBox.textContent?.includes("Main Tent"));
    assert.ok(devBox.textContent?.includes("Max RH"));
    assert.ok(devBox.textContent?.includes("68%"));

    // Active tent badges appear inside the phase table itself (not merely in #sel-tent)
    const phaseTable = mustEl<HTMLElement>(
      root.querySelector(".targets-phase-table"),
      ".targets-phase-table",
    );
    const activePillsText = Array.from(
      phaseTable.querySelectorAll<HTMLElement>(".targets-active-pill"),
    ).map((el) => el.textContent?.trim() ?? "");
    assert.ok(activePillsText.some((txt) => txt.includes("Main Tent")));
    assert.ok(activePillsText.some((txt) => txt.includes("Veg Tent")));

    const extraBar = mustEl<HTMLElement>(
      root.querySelector('[data-live-slot="targets-extra"]'),
      "targets-extra live bar",
    );
    assert.ok(extraBar.textContent?.includes("Coco Bed"));
    assert.ok(extraBar.textContent?.includes("48.2%"));
    assert.ok(extraBar.textContent?.includes("1.65"));
    assert.ok(extraBar.textContent?.includes("5.9"));
    assert.ok(extraBar.textContent?.includes("20.1 °C"));
    assert.ok(extraBar.textContent?.includes("2.6 °C"));
    assert.ok(extraBar.textContent?.includes("Jar A"));
    assert.ok(extraBar.textContent?.includes("65.0%"));

    // Live RH 64 exceeds max_rh_pct 60 -> badge-danger, and clickable live chips open more-info
    assert.ok(root.querySelector("tr.row-active .live-inline.badge-danger"));
    assert.ok(phaseTable.textContent?.includes("1.22 kPa"));
    assert.ok(phaseTable.textContent?.includes("820"));
    const openedEntities: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      const entityId = extractMoreInfoEntityId(ev);
      if (entityId) openedEntities.push(entityId);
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
    const curHass = mustHass(card);
    card.hass = {
      ...curHass,
      states: {
        ...curHass.states,
        "sensor.main_temp": { state: "25.3", attributes: {} },
      },
    };
    await card.updateComplete;
    assert.equal(checklist.open, true);
  });

  test("switches chart metrics, genetics schedules, tents with live zone updates, and drying checklist auto-open", async () => {
    const card = await mountCard(KrautControlFieldGuideCard, { settle: false });
    const { config, hass } = createTargetsMultiTentFixture();
    card.setConfig(config);
    card.hass = hass;
    await waitForTabReady(card, { tab: "targets" });

    const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

    const metricUnitTokens: ReadonlyArray<readonly ["temp" | "rh" | "dli" | "vpd", string]> = [
      ["temp", "°C"],
      ["rh", "%"],
      ["dli", "mol"],
      ["vpd", "kPa"],
    ];
    const renderedChartSvgs = new Set<string>();
    for (const [metric, expectedUnit] of metricUnitTokens) {
      const btn = mustEl<HTMLButtonElement>(
        root.querySelector(`[data-chart-metric="${metric}"]`),
        `metric ${metric}`,
      );
      btn.click();
      await card.updateComplete;
      assert.equal(btn.getAttribute("aria-pressed"), "true");
      const chartSvg = mustEl<SVGElement>(
        root.querySelector('[data-chart-slot="phase-profile"] svg'),
        `phase-profile svg for ${metric}`,
      );
      assert.ok(chartSvg.textContent?.includes(expectedUnit));
      renderedChartSvgs.add(chartSvg.outerHTML);
    }
    assert.equal(renderedChartSvgs.size, 4);

    const autoBtn = mustEl<HTMLButtonElement>(
      root.querySelector('[data-genetics="autoflower"]'),
      "autoflower btn",
    );
    autoBtn.click();
    await card.updateComplete;
    assert.equal(autoBtn.getAttribute("aria-pressed"), "true");
    assert.ok(autoBtn.textContent?.includes("20/4"));
    const autoLightPills = Array.from(
      root.querySelectorAll<HTMLElement>(".targets-phase-table .targets-light-pill"),
    ).map((el) => el.textContent?.trim());
    assert.ok(autoLightPills.includes("20/4"));

    const photoBtn = mustEl<HTMLButtonElement>(
      root.querySelector('[data-genetics="photoperiod"]'),
      "photoperiod btn",
    );
    photoBtn.click();
    await card.updateComplete;
    assert.equal(photoBtn.getAttribute("aria-pressed"), "true");
    const photoLightPills = Array.from(
      root.querySelectorAll<HTMLElement>(".targets-phase-table .targets-light-pill"),
    ).map((el) => el.textContent?.trim());
    assert.ok(photoLightPills.includes("12/12"));
    assert.ok(photoLightPills.includes("18/6"));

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
    const curHass = mustHass(card);
    card.hass = {
      ...curHass,
      states: {
        ...curHass.states,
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
    const activePhaseRows = root.querySelectorAll(".targets-phase-table tbody tr.row-active");
    const activeSubRows = root.querySelectorAll(".targets-sub-table tbody tr.row-active");
    assert.equal(activePhaseRows.length, 1);
    assert.ok(activePhaseRows[0].textContent?.includes("Drying"));
    assert.equal(activeSubRows.length, 1);
    assert.ok(activeSubRows[0].textContent?.includes("Standard soil"));
    // Drying phase auto-opens and highlights the 60/60 checklist
    const dryingChecklist = mustEl<HTMLDetailsElement>(
      root.querySelector("details.targets-checklist"),
      "drying checklist",
    );
    assert.equal(dryingChecklist.open, true);
    assert.ok(dryingChecklist.classList.contains("is-active"));
  });
});

function installMinimalLocaleFetchMock(): void {
  const baseEn = loadFieldGuideLocale("en");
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

  const origFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/custom_empty_zones/")) {
        return new Response(JSON.stringify(minimalLocaleNoZones), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }
      if (url.includes("/custom_empty_syms/")) {
        return new Response(JSON.stringify(minimalLocaleEmptySyms), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }
      return origFetch(input, init);
    },
  );
}

describe("Diagnostics tab triage, live overlays, and minimal locale fallbacks", () => {
  test("switches zones and symptoms, renders live overlays with more-info, and hides AI button when unconfigured", async () => {
    const { hass } = createMockHass({
      locale: { language: "en" },
      states: {
        "sensor.diag_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.diag_temp": { state: "23.5", attributes: {} },
        "sensor.diag_rh": { state: "58", attributes: {} },
        "sensor.diag_vpd": { state: "1.25", attributes: {} },
        "binary_sensor.diag_cond": { state: "on", attributes: {} },
      },
    });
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
      hass,
      settle: false,
    });
    await waitForTabReady(card, { tab: "diagnostics" });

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
      const entityId = extractMoreInfoEntityId(ev);
      if (entityId) moreInfoIds.push(entityId);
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
    // Flowers first symptom (bud rot) flags RH 58% above max_rh_pct 55 as badge-danger
    const flowerRhChip = mustEl<HTMLElement>(
      root.querySelector('[data-live-slot="diag-live"] [data-entity-id="sensor.diag_rh"]'),
      "flowers live RH chip",
    );
    assert.ok(flowerRhChip.classList.contains("badge-danger"));
    const symBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-symptom]"));
    assert.ok(symBtns.length >= 2);
    symBtns[1].click();
    await card.updateComplete;
    assert.equal(symBtns[1].getAttribute("aria-pressed"), "true");
    assert.equal(root.querySelector(".diag-sym-counter")?.textContent?.trim(), "2 / 5");

    mustEl<HTMLButtonElement>(root.querySelector('[data-zone="pests"]'), "pests zone").click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-live-slot="diag-live"]')?.textContent?.includes("23.5"));

    // Clicking the in-app chapter link in Diagnostics routes straight to the Handbook tab
    const chapterBtn = mustEl<HTMLButtonElement>(
      root.querySelector("button.diag-chapter-link[data-open-chapter]"),
      "diagnostics chapter link",
    );
    const targetChapter = chapterBtn.dataset.openChapter ?? "";
    assert.ok(targetChapter.length > 0);
    chapterBtn.click();
    await waitForTabReady(card, { tab: "chapters" });
    assert.ok(root.querySelector(`[data-chapter-num="${targetChapter}"]`));
  });

  test("handles empty triage_zones and stripped locale UI fallbacks across all tabs", async () => {
    installMinimalLocaleFetchMock();

    const { hass, wsCalls } = createMockHass({
      locale: { language: "en" },
      states: { "sensor.m1_status": { state: "optimal", attributes: {} } },
      callWS: (msg) => {
        if (msg.type === "kraut_control/ai_upload_photo") {
          return {
            media_content_id: "media-source://kraut_control/ai_upload/min_1",
            media_content_type: "image/jpeg",
            bytes: 10,
          };
        }
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "disabled",
            user_photos_attached: 1,
            analysis: "Minimal check OK",
          },
        };
      },
    });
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
      hass,
      settle: false,
    });
    await waitForTabReady(c1, { tab: "diagnostics" });
    const r1 = mustEl<ShadowRoot>(c1.shadowRoot, "c1 shadowRoot");
    assert.equal(r1.querySelector(".result-box"), null);

    // Exercise AI check fallback strings with stripped ui locale and unnamed non-AI tent
    mustEl<HTMLButtonElement>(r1.getElementById("tab-ai_check"), "c1 ai tab").click();
    await waitForTabReady(c1, { tab: "ai_check" });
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
    assert.ok(wsCalls.some((m) => m.type === "kraut_control/ai_upload_photo"));
    assert.ok(r1.querySelector(".ai-result-box")?.textContent?.includes("+1 photo(s)"));
    assert.ok(r1.querySelector(".ai-result-box")?.textContent?.includes("Minimal check OK"));

    const c1TentSel = mustEl<HTMLSelectElement>(r1.getElementById("sel-tent"), "c1 tent sel");
    c1TentSel.value = "1";
    c1TentSel.dispatchEvent(new Event("change"));
    await c1.updateComplete;
    const c1AiPanel = mustEl<HTMLElement>(r1.getElementById("panel-ai_check"), "c1 ai panel");
    assert.ok(c1AiPanel.textContent?.includes("Growbox"));
    assert.equal(r1.getElementById("form-ai-check"), null);

    // Every remaining tab renders cleanly with fallback UI strings when locale fields are stripped
    mustEl<HTMLButtonElement>(r1.getElementById("tab-calculators"), "c1 calc tab").click();
    await waitForTabReady(c1, { tab: "calculators" });
    mustEl<HTMLButtonElement>(r1.querySelector('[data-calc="ec"]'), "c1 ec pill").click();
    await c1.updateComplete;
    assert.ok(r1.querySelector('[data-calc-panel="ec"]'));

    mustEl<HTMLButtonElement>(r1.getElementById("tab-targets"), "c1 targets tab").click();
    await waitForTabReady(c1, { tab: "targets" });
    assert.ok(r1.querySelector(".targets-phase-table"));

    mustEl<HTMLButtonElement>(r1.getElementById("tab-setup"), "c1 setup tab").click();
    await waitForTabReady(c1, { tab: "setup" });
    assert.equal(r1.querySelectorAll(".setup-report").length, 1);
    assert.ok(r1.querySelector(".setup-warmup-box"));

    mustEl<HTMLButtonElement>(r1.getElementById("tab-chapters"), "c1 chapters tab").click();
    await waitForTabReady(c1, { tab: "chapters" });
    assert.ok(r1.querySelector(".hb-empty-state"));
    assert.equal(r1.querySelector("[data-search-count]")?.textContent?.trim(), "0 / 0");
  });

  test("handles empty symptom lists, symptoms without confused field, and Ask-AI prompt fallbacks", async () => {
    installMinimalLocaleFetchMock();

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
      settle: false,
    });
    await waitForTabReady(c2, { tab: "diagnostics" });
    const r2 = mustEl<ShadowRoot>(c2.shadowRoot, "c2 shadowRoot");
    // First zone has empty symptoms -> renders nothing
    assert.equal(r2.querySelector(".result-box"), null);

    // Switch to plain_zone (symptom without confused field, and ask-ai button without ai_prompts)
    window.sessionStorage.setItem(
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
      settle: false,
    });
    await waitForTabReady(c3, { tab: "diagnostics" });
    const r3 = mustEl<ShadowRoot>(c3.shadowRoot, "c3 shadowRoot");
    assert.ok(r3.querySelector(".result-title")?.textContent?.includes("Plain Cause"));
    assert.equal(r3.querySelector(".diag-confused"), null);
    // Clicking empty_zone pill triggers onSelectZone with empty firstSymptomId fallback
    mustEl<HTMLButtonElement>(
      r3.querySelector('[data-zone="empty_zone"]'),
      "empty_zone pill",
    ).click();
    await c3.updateComplete;
    assert.equal(r3.querySelector(".result-box"), null);

    // Verify Ask AI button uses buildSymptomPromptText fallback when ai_prompts is undefined
    window.sessionStorage.setItem(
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
      settle: false,
    });
    await waitForTabReady(c4, { tab: "diagnostics" });
    const r4 = mustEl<ShadowRoot>(c4.shadowRoot, "c4 shadowRoot");
    mustEl<HTMLButtonElement>(r4.querySelector("[data-ask-ai-symptom]"), "ask ai btn").click();
    await waitForTabReady(c4, { tab: "ai_check" });
    assert.equal(
      mustEl<HTMLInputElement>(r4.getElementById("in-ai-focus"), "#in-ai-focus").value,
      "Plain Cause (Plain Leaf)",
    );
    // Exercise chapters/glossary fallbacks when optional locale fields are omitted
    mustEl<HTMLButtonElement>(r4.getElementById("tab-chapters"), "c4 chapters tab").click();
    await waitForTabReady(c4, { tab: "chapters" });
    assert.equal(r4.querySelectorAll(".chapter-row").length, 1);
    mustEl<HTMLButtonElement>(r4.querySelector('[data-hbmode="glossary"]'), "c4 glossary").click();
    await c4.updateComplete;
    const strippedTerms = Array.from(r4.querySelectorAll<HTMLElement>("[data-glossary-term]")).map(
      (el) => el.getAttribute("data-glossary-term"),
    );
    assert.deepEqual(strippedTerms, ["Alpha", "Beta"]);
  });
});

test("Chapters & Glossary tab switches modes, resets category pills, and handles empty search results", async () => {
  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "chapters",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [],
    },
    settle: false,
  });
  await waitForTabReady(card, { tab: "chapters" });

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

  // Empty-state reset in Chapters mode clears BOTH search query and active part filter
  searchInput.value = "zzznonexistentchapter999";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelectorAll(".chapter-row").length, 0);
  assert.ok(root.querySelector("[data-search-count]")?.textContent?.includes("0 / 16"));
  assert.ok(root.querySelector("[data-search-clear]"));
  assert.ok(root.querySelector("[data-search-reset]"));

  mustEl<HTMLButtonElement>(root.querySelector("[data-search-reset]"), "chapters reset").click();
  await card.updateComplete;
  assert.equal(searchInput.value, "");
  assert.equal(root.querySelectorAll(".chapter-row").length, 16);
  assert.equal(root.querySelectorAll(".chapter-part-heading").length, 3);

  // Escape inside Chapters search clears query and restores focus to #in-search
  searchInput.value = "vpd";
  searchInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.ok(root.querySelectorAll(".chapter-row").length < 16);
  let searchFocused = false;
  const origSearchFocus = searchInput.focus.bind(searchInput);
  searchInput.focus = () => {
    searchFocused = true;
  };
  searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(card);
  assert.equal(searchInput.value, "");
  assert.equal(searchFocused, true);
  assert.equal(root.querySelectorAll(".chapter-row").length, 16);
  searchInput.focus = origSearchFocus;

  const legalNote = root.querySelector(".hb-legal-note");
  assert.ok(legalNote?.textContent?.trim(), "renders neutral handbook legal note");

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

  // Exercise mobile category strip scroll buttons, scroll event hints, and scrollIntoView
  const catWrap = mustEl<HTMLElement>(root.querySelector(".hb-cat-strip-wrap"), "cat strip wrap");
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
  Object.defineProperty(catStrip, "scrollBy", {
    value: undefined,
    configurable: true,
    writable: true,
  });
  catStrip.scrollLeft = 200;
  mustEl<HTMLButtonElement>(root.querySelector(".hb-cat-scroll-left"), "cat scroll left").click();
  assert.ok(catStrip.scrollLeft < 200);
  catStrip.scrollLeft = 250;
  catStrip.dispatchEvent(new Event("scroll"));
  assert.equal(catWrap.classList.contains("can-scroll-left"), true);
  assert.equal(catWrap.classList.contains("can-scroll-right"), true);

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
  const { hass } = createMockHass({ language: "de" });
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
    hass,
    settle: false,
  });
  await waitForTabReady(card, { tab: "setup" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Retired Settings Finder and misplaced devices legend are absent
  assert.equal(root.querySelector(".setup-where-box"), null);
  assert.equal(root.querySelector(".setup-devices-hint"), null);

  // Admin-gated "Open Settings Hub" shortcut in footer navigates and queues scope handoff
  const nav = captureLocationNavigation(() => {
    mustEl<HTMLButtonElement>(
      root.querySelector("footer.setup-footer [data-open-settings-hub]"),
      "open settings hub button",
    ).click();
  });
  assert.equal(nav.navigated, true);
  assert.equal(nav.pathname, "/kraut-control/settings");
  assert.deepEqual(consumeSettingsHandoff(), { scopeId: "tent_setup" });
});

test("My Setup admin-gated Reset recommendations confirms inline, calls WS, shows toast, refreshes payload, and handles localized errors", async () => {
  const wsCalls: Array<Record<string, unknown>> = [];
  let shouldFailReset = true;
  let refreshCount = 0;

  const { hass } = createMockHass({
    language: "de",
    user: { is_admin: true },
  });
  hass.callWS = async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
    wsCalls.push(msg);
    if (msg.type === "kraut_control/reset_setup_recommendations") {
      if (shouldFailReset) {
        throw { code: "home_assistant_error", message: "Reset fehlgeschlagen" };
      }
      return { ok: true, entry_id: "tent_reset", cleared_roles: ["exhaust"] } as T;
    }
    if (msg.type === "kraut_control/field_guide_config") {
      refreshCount += 1;
      return {
        setup_advisor: [
          {
            entry_id: "tent_reset",
            growbox: "Zelt Reset",
            setup_stage: "starter",
            observed_hours: 0,
            warmup_hours: 72,
            warmup_complete: false,
            i18n: {
              de: {
                setup_stage_label: "Starter",
                capabilities: [],
                recommendations: [],
              },
            },
          },
        ],
      } as T;
    }
    return {} as T;
  };

  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
      language: "de",
      initial_tab: "setup",
      available_locales: ["de", "en"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      tent_contexts: [
        {
          entry_id: "tent_reset",
          name: "Zelt Reset",
          phase: "early_veg",
          genetics: "photoperiod",
          is_lights_on: true,
        },
      ],
      setup_advisor: [
        {
          entry_id: "tent_reset",
          growbox: "Zelt Reset",
          setup_stage: "precision",
          observed_hours: 96,
          warmup_hours: 72,
          warmup_complete: true,
          i18n: {
            de: {
              setup_stage_label: "Präzision",
              capabilities: [],
              recommendations: [
                {
                  code: "add_dehum",
                  priority: "P1",
                  title: "Entfeuchter",
                  reason: "Hohe Nacht-rF",
                },
              ],
            },
          },
        },
      ],
    },
    hass,
    settle: false,
  });
  await waitForTabReady(card, { tab: "setup" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // 1) Click Reset -> inline confirm bar opens; Cancel closes it without WS call
  const resetBtn = mustEl<HTMLButtonElement>(
    root.querySelector("[data-setup-reset-btn]"),
    "setup reset button",
  );
  resetBtn.click();
  await card.updateComplete;
  assert.ok(root.querySelector("[data-setup-reset-confirm-bar]"));
  mustEl<HTMLButtonElement>(
    root.querySelector("[data-setup-reset-cancel]"),
    "setup reset cancel",
  ).click();
  await card.updateComplete;
  assert.equal(root.querySelector("[data-setup-reset-confirm-bar]"), null);
  assert.equal(wsCalls.length, 0);

  // 2) Confirm while backend errors -> shows localized dismissible error alert
  resetBtn.click();
  await card.updateComplete;
  mustEl<HTMLButtonElement>(
    root.querySelector("[data-setup-reset-confirm]"),
    "setup reset confirm",
  ).click();
  await settle(card);
  assert.equal(wsCalls.length, 1);
  assert.deepEqual(wsCalls[0], {
    type: "kraut_control/reset_setup_recommendations",
    language: "de",
    entry_id: "tent_reset",
  });
  const errRegion = mustEl<HTMLElement>(
    root.querySelector(".setup-reset-error-region"),
    "reset error region",
  );
  assert.ok(errRegion.textContent?.includes("Reset fehlgeschlagen"));
  mustEl<HTMLButtonElement>(errRegion.querySelector(".kc-retry-btn"), "dismiss error").click();
  await card.updateComplete;
  assert.equal(errRegion.textContent?.trim(), "");

  // 3) Confirm when backend succeeds -> dispatches toast and refreshes backend payload in place
  shouldFailReset = false;
  const toasts: string[] = [];
  const onNotify = (ev: Event) => {
    const detail = (ev as CustomEvent<{ message?: string }>).detail;
    if (detail?.message) toasts.push(detail.message);
  };
  window.addEventListener("hass-notification", onNotify);
  try {
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-setup-reset-confirm]"),
      "setup reset confirm retry",
    ).click();
    await settle(card);
  } finally {
    window.removeEventListener("hass-notification", onNotify);
  }
  assert.equal(root.querySelector("[data-setup-reset-confirm-bar]"), null);
  assert.equal(refreshCount, 1);
  assert.ok(toasts.some((msg) => msg.includes("Setup-Empfehlungen zurückgesetzt")));
  assert.equal(root.querySelectorAll(".setup-rec-item").length, 0);

  // 4) Non-admin user does not see the Reset button
  card.hass = createMockHass({ language: "de", user: { is_admin: false } }).hass;
  await card.updateComplete;
  assert.equal(root.querySelector("[data-setup-reset-btn]"), null);
});

test("Setup Advisor scopes identically named growboxes by entry_id and gates Settings Hub button on admin and path", async () => {
  const card = await mountCard(KrautControlFieldGuideCard, { settle: false });
  const baseCfg: FieldGuideConfig = {
    language: "en",
    initial_tab: "setup",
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
  card.hass = createMockHass({ language: "en", user: { is_admin: true } }).hass;
  await waitForTabReady(card, { tab: "setup" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  assert.equal(root.querySelectorAll(".setup-report").length, 1);
  assert.ok(root.textContent?.includes("Starter Alpha"));
  assert.ok(!root.textContent?.includes("Full Beta"));
  assert.equal(root.querySelector("[data-open-settings-hub]"), null);

  // Switch #sel-tent to second identically-named Growbox -> entry_beta report renders
  const selTent = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  selTent.value = "1";
  selTent.dispatchEvent(new Event("change"));
  await card.updateComplete;
  assert.ok(root.textContent?.includes("Full Beta"));
  assert.ok(!root.textContent?.includes("Starter Alpha"));

  // 2) Unsafe settings_view_path fails closed even for admins
  card.setConfig({ ...baseCfg, settings_view_path: "javascript:alert(1)" });
  await card.updateComplete;
  assert.equal(root.querySelector("[data-open-settings-hub]"), null);

  // 3) Non-admin WITH valid settings_view_path -> button still hidden
  card.setConfig({ ...baseCfg, settings_view_path: "/kraut-control/settings" });
  card.hass = createMockHass({ language: "en", user: { is_admin: false } }).hass;
  await card.updateComplete;
  assert.equal(root.querySelector("[data-open-settings-hub]"), null);

  // 4) Admin WITH settings_view_path -> button renders in footer, navigates to configured path, and scopes handoff to entry_beta
  card.hass = createMockHass({ language: "en", user: { is_admin: true } }).hass;
  await card.updateComplete;
  const hubBtn = mustEl<HTMLButtonElement>(
    root.querySelector("footer.setup-footer [data-open-settings-hub]"),
    "open settings hub button",
  );
  const nav = captureLocationNavigation(() => {
    hubBtn.click();
  });
  assert.equal(nav.navigated, true);
  assert.equal(nav.pathname, "/kraut-control/settings");
  assert.deepEqual(consumeSettingsHandoff(), { scopeId: "entry_beta" });
});

test("Targets tab switches autoflower hours, AKF RH cap, and deviations per focused tent", async () => {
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
  card.hass = createMockHass({ language: "en" }).hass;
  await waitForTabReady(card, { tab: "targets" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Tent 1: 20/4 autoflower schedule, AKF RH cap active (65–68%*), and Auto Tent deviation only
  const autoBtn = mustEl<HTMLButtonElement>(
    root.querySelector('[data-genetics="autoflower"]'),
    "autoflower button",
  );
  assert.ok(autoBtn.textContent?.includes("20/4"));
  assert.ok(root.querySelector(".targets-akf-note"));
  assert.ok(root.querySelector('td[aria-describedby="targets-akf-note"]'));
  assert.ok(root.textContent?.includes("65–68%*"));
  const devBox1 = mustEl<HTMLElement>(root.querySelector(".deviations-box"), "deviations tent 1");
  assert.ok(devBox1.textContent?.includes("Auto Tent"));
  assert.ok(devBox1.textContent?.includes("20/4"));
  assert.ok(!devBox1.textContent?.includes("Clone Dome Tent"));

  // German locale formats AKF-capped RH band with DIN 5008 non-breaking space before "%"
  card.hass = createMockHass({ language: "de" }).hass;
  await settle(card);
  assert.ok(root.textContent?.includes("65–68\u00a0%*"));

  // Switch #sel-tent to Tent 2 -> 18/6 schedule, uncapped 65–72 % (no AKF note), Clone Dome deviation only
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
  assert.equal(root.querySelector('td[aria-describedby="targets-akf-note"]'), null);
  assert.ok(root.textContent?.includes("65–72\u00a0%"));
  const devBox2 = mustEl<HTMLElement>(root.querySelector(".deviations-box"), "deviations tent 2");
  assert.ok(devBox2.textContent?.includes("Clone Dome Tent"));
  assert.ok(devBox2.textContent?.includes("26–27 °C"));
  assert.ok(!devBox2.textContent?.includes("Auto Tent"));
});

test("Targets syncs live phase switches into multi-tent active_entries, Diagnostics wraps search listitems with Escape/focus return, and Setup names progressbar cleanly", async () => {
  const { hass } = createMockHass({
    language: "en",
    states: {
      "select.alpha_phase": { state: "late_flower" },
      "sensor.alpha_temp": { state: "23.0" },
      "select.beta_phase": { state: "drying" },
    },
  });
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
    hass,
    settle: false,
  });
  await waitForTabReady(card, { tab: "targets" });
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

  // Diagnostics search wraps <button> inside [role="listitem"], clears on Escape, and selects hits cleanly
  mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
  await waitForTabReady(card, { tab: "diagnostics" });
  const diagInput = mustEl<HTMLInputElement>(
    root.getElementById("in-diag-search"),
    "#in-diag-search",
  );
  diagInput.value = "yellow";
  diagInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  assert.equal(root.querySelector('button[role="listitem"]'), null);
  const firstHit = mustEl<HTMLButtonElement>(
    root.querySelector('[role="listitem"] > button.diag-search-hit'),
    "diagnostics search hit",
  );

  let diagFocused = false;
  const origDiagFocus = diagInput.focus.bind(diagInput);
  diagInput.focus = () => {
    diagFocused = true;
  };
  mustEl<HTMLElement>(root.querySelector(".diag-search-block"), ".diag-search-block").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await settle(card);
  assert.equal(diagInput.value, "");
  assert.equal(diagFocused, true);
  diagInput.focus = origDiagFocus;

  // Selecting a cross-zone search hit jumps to that zone/symptom and clears search
  diagInput.value = "botrytis";
  diagInput.dispatchEvent(new Event("input"));
  await card.updateComplete;
  const botrytisHit = mustEl<HTMLButtonElement>(
    root.querySelector('[role="listitem"] > button.diag-search-hit'),
    "botrytis search hit",
  );
  assert.notEqual(botrytisHit.dataset.diagSearchHit, firstHit.dataset.diagSearchHit);
  botrytisHit.click();
  await settle(card);
  assert.equal(diagInput.value, "");
  assert.equal(
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-zone="flowers"]'),
      "flowers zone active",
    ).getAttribute("aria-pressed"),
    "true",
  );

  // Setup progressbar has accessible name & valuetext; generic .tier-legend div has no aria-label
  mustEl<HTMLButtonElement>(root.getElementById("tab-setup"), "#tab-setup").click();
  await waitForTabReady(card, { tab: "setup" });
  const pb = mustEl<HTMLElement>(root.querySelector('[role="progressbar"]'), "warmup progressbar");
  assert.ok(pb.getAttribute("aria-label"));
  assert.ok(pb.getAttribute("aria-valuetext")?.includes("25%"));
  assert.equal(root.querySelector(".tier-legend")?.getAttribute("aria-label"), null);
});

test("Targets tab keeps disabled manual axes neutral (badge-soft) while P1 max_rh_pct still flags danger", async () => {
  const { hass } = createMockHass({
    locale: { language: "en" },
    states: {
      "sensor.mv_status": { state: "optimal", attributes: { is_lights_on: true } },
      // Floating 29 °C (well above late_flower 24 °C) must stay neutral badge-soft, not danger!
      "sensor.mv_temp": { state: "29.0", attributes: {} },
      // 72% RH exceeds P1 max_rh_pct 68 -> must still flag badge-danger!
      "sensor.mv_rh": { state: "72", attributes: {} },
      "sensor.mv_vpd": { state: "1.10", attributes: {} },
    },
  });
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
    hass,
    settle: false,
  });
  await waitForTabReady(card, { tab: "targets" });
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
  assert.equal(
    root.querySelectorAll("tr.row-active td.targets-cell-metric .targets-cell-inner").length,
    5,
  );

  // German locale formats canopy live chips with decimal comma and DIN 5008 non-breaking space before "%"
  card.hass = { ...mustHass(card), language: "de", locale: { language: "de" } };
  await settle(card);
  const deTempChip = mustEl<HTMLElement>(
    root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.mv_temp"]'),
    "de temp chip",
  );
  const deRhChip = mustEl<HTMLElement>(
    root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.mv_rh"]'),
    "de rh chip",
  );
  const deVpdChip = mustEl<HTMLElement>(
    root.querySelector('tr.row-active button.live-inline[data-entity-id="sensor.mv_vpd"]'),
    "de vpd chip",
  );
  assert.ok(deTempChip.textContent?.includes("29,0 °C"));
  assert.ok(deRhChip.textContent?.includes("72,0\u00a0%"));
  assert.ok(deVpdChip.textContent?.includes("1,10 kPa"));

  // Diagnostics leaf schematics use recessed surface token instead of raw secondary-background-color
  mustEl<HTMLButtonElement>(root.getElementById("tab-diagnostics"), "#tab-diagnostics").click();
  await waitForTabReady(card, { tab: "diagnostics" });
  const symptomSvg = mustEl<SVGElement>(root.querySelector(".symptom-svg"), ".symptom-svg");
  assert.ok(symptomSvg.outerHTML.includes("var(--kc-surface-recessed"));
  assert.ok(!symptomSvg.outerHTML.includes("var(--secondary-background-color"));
});

test("Chapter deep-link handles location-changed while mounted, highlights row until timer expires, and re-scrolls when pushed out of viewport", async () => {
  const { hass } = createMockHass({ locale: { language: "en" } });
  const card = await mountCard(KrautControlFieldGuideCard, {
    config: {
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "targets",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
    },
    hass,
    settle: false,
  });
  await waitForTabReady(card, { tab: "targets" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Pre-load chapters tab chunk once, then return to targets so deep-link resolves synchronously under fake timers.
  mustEl<HTMLButtonElement>(root.getElementById("tab-chapters"), "#tab-chapters").click();
  await waitForTabReady(card, { tab: "chapters" });
  mustEl<HTMLButtonElement>(root.getElementById("tab-targets"), "#tab-targets").click();
  await settle(card);

  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origMatchMedia = window.matchMedia;
  const rafQueue: FrameRequestCallback[] = [];
  let rafId = 0;

  vi.useFakeTimers();
  try {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return ++rafId;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = vi.fn();
    window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);

    // 1) Dispatching `location-changed` while already mounted consumes deep-link, opens Chapters, and highlights chapter 04.
    requestFieldGuideDeepLink({ tab: "chapters", chapterNum: "04" });
    window.dispatchEvent(new CustomEvent("location-changed"));
    await card.updateComplete;
    await card.updateComplete;

    const ch04 = mustEl<HTMLElement>(
      root.querySelector('article.chapter-row[data-chapter-num="04"]'),
      "chapter 04 row",
    );
    assert.ok(ch04.classList.contains("is-highlighted"));

    // Simulate HA layout shift pushing chapter 04 below the viewport before the follow-up timer fires.
    const scrollCalls: Array<ScrollIntoViewOptions | boolean | undefined> = [];
    ch04.scrollIntoView = (opts?: ScrollIntoViewOptions | boolean) => {
      scrollCalls.push(opts);
    };
    ch04.getBoundingClientRect = () =>
      ({
        top: 1200,
        bottom: 1320,
        height: 120,
        left: 0,
        right: 400,
        width: 400,
        x: 0,
        y: 1200,
        toJSON: () => ({}),
      }) as DOMRect;

    // Drain rAF -> arms 180ms settle timer -> follow-up re-scrolls smoothly.
    while (rafQueue.length > 0) rafQueue.shift()?.(16);
    await vi.advanceTimersByTimeAsync(200);
    assert.equal(scrollCalls.length, 1);
    assert.deepEqual(scrollCalls[0], { behavior: "smooth", block: "center" });

    // Reduced motion uses "auto" scroll behavior on a second deep-link and cancels/replaces the prior highlight timer.
    scrollCalls.length = 0;
    window.matchMedia = vi.fn(() => ({ matches: true }) as MediaQueryList);
    requestFieldGuideDeepLink({ tab: "chapters", chapterNum: "04" });
    window.dispatchEvent(new CustomEvent("location-changed"));
    await card.updateComplete;
    await card.updateComplete;
    while (rafQueue.length > 0) rafQueue.shift()?.(32);
    await vi.advanceTimersByTimeAsync(200);
    assert.ok(scrollCalls.length >= 1);
    assert.deepEqual(scrollCalls.at(-1), { behavior: "auto", block: "center" });

    // After 4000ms highlight duration expires, `.is-highlighted` clears automatically.
    await vi.advanceTimersByTimeAsync(4000);
    await card.updateComplete;
    assert.equal(ch04.classList.contains("is-highlighted"), false);

    // Fallback when requestAnimationFrame is unavailable still arms follow-up timer cleanly,
    // and disconnecting cancels active highlight & pending follow-up timers.
    // @ts-expect-error testing non-rAF fallback branch
    globalThis.requestAnimationFrame = undefined;
    requestFieldGuideDeepLink({ tab: "chapters", chapterNum: "05" });
    window.dispatchEvent(new CustomEvent("location-changed"));
    await card.updateComplete;
    await card.updateComplete;
    const ch05 = mustEl<HTMLElement>(
      root.querySelector('article.chapter-row[data-chapter-num="05"]'),
      "chapter 05 row",
    );
    assert.ok(ch05.classList.contains("is-highlighted"));
    card.remove();
    await vi.advanceTimersByTimeAsync(5000);
  } finally {
    vi.useRealTimers();
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    window.matchMedia = origMatchMedia;
  }
});
