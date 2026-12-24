import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  buildExportFilename,
  buildScopeOptions,
  clampAndRoundNumber,
  collectActiveLimitRows,
  countSettingsRows,
  extractSharedLungRooms,
  filterGroupRows,
  formatImportValidationCode,
  formatOptionCandidateDisplay,
  groupRowsBySubBlock,
  isAdminAccessBlocked,
  orderGroupsIntoBuckets,
  pairRenderableRows,
  parseImportJson,
  partitionGroupRows,
  readLiveNumberValue,
  readLiveSelectValue,
  readLiveSwitchState,
  resolveDefaultGrowboxCategory,
  rowNeedsConfirmation,
  searchCatalogAcrossScopes,
} from "../src/cards/settings/helpers.ts";
import { MAX_IMPORT_FILE_BYTES } from "../src/cards/settings/portability_controller.ts";
import { KrautControlSettingsCard } from "../src/cards/settings/settings-card.ts";
import type {
  HomeAssistant,
  SettingsCatalogPayload,
  SettingsExportPayload,
  SettingsImportResultPayload,
  SettingsUpdateResultPayload,
} from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

function makeCatalogPayload(
  overrides: Partial<SettingsCatalogPayload> = {},
): SettingsCatalogPayload {
  return {
    found: true,
    language: "en",
    scope: "all",
    integration_url: "/config/integrations/integration/kraut_control",
    global_group: {
      key: "global",
      title: "All Growboxes (Global)",
      icon: "mdi:earth",
      configured: true,
      modified_count: 1,
      deep_link: "/config/integrations/integration/kraut_control",
      rows: [
        {
          id: "global:register_sidebar_dashboard",
          key: "register_sidebar_dashboard",
          group: "global",
          label: "Sidebar dashboard",
          description: "Automatically register KrautControl in the sidebar.",
          source: "options",
          source_label: "Options",
          menu_path: "Integration → Configure → Climate, Light & Dashboard",
          deep_link: "/config/integrations/integration/kraut_control",
          value_display: "Mixed (1/2 growboxes)",
          default_display: "On",
          is_modified: true,
          is_expert: false,
          requires_reload: false,
          effective_hint: "Different values across growboxes.",
          effective_tone: "info",
          keywords: "sidebar dashboard seitenleiste",
        },
      ],
    },
    growboxes: [
      {
        entry_id: "entry_alpha",
        name: "Tent Alpha",
        phase: "early_flower",
        phase_label: "Early / Mid Flower",
        operating_mode: "autopilot",
        operating_mode_label: "Autopilot",
        status_entity_id: "sensor.tent_alpha_status",
        modified_count: 2,
        groups: [
          {
            key: "exhaust",
            title: "Exhaust & Carbon Filter",
            icon: "mdi:fan",
            configured: true,
            modified_count: 1,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "entry_alpha:exhaust_fan",
                key: "exhaust_fan",
                group: "exhaust",
                label: "Exhaust fan",
                description: "Primary tent exhaust actuator.",
                source: "reconfigure",
                source_label: "Setup / Reconfigure",
                menu_path: "Integration → Reconfigure → Step 2",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "AC Infinity T6",
                is_modified: false,
                is_expert: false,
                requires_reload: true,
                keywords: "exhaust fan abluft fan.alpha_exhaust",
              },
              {
                id: "entry_alpha:max_exhaust_speed",
                key: "max_exhaust_speed",
                group: "exhaust",
                label: "Maximum exhaust speed",
                description: "Upper speed limit for exhaust noise control.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "80%",
                default_display: "100%",
                unit: "%",
                is_modified: true,
                is_expert: false,
                requires_reload: false,
                is_active_limit: true,
                effective_hint: "Currently capping actuator at 80% (unconstrained target 100%).",
                effective_tone: "warn",
                keywords: "max exhaust abluft maximum number.alpha_max_exhaust",
                entity_control: {
                  entity_id: "number.alpha_max_exhaust",
                  domain: "number",
                  min: 20,
                  max: 100,
                  step: 5,
                  unit: "%",
                  disabled_in_registry: false,
                },
              },
            ],
          },
          {
            key: "light_photoperiod",
            title: "Light & Photoperiod",
            icon: "mdi:white-balance-sunny",
            configured: true,
            modified_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "entry_alpha:light_intensity_mode",
                key: "light_intensity_mode",
                group: "light_photoperiod",
                label: "Light intensity mode",
                description: "Fixed max %, phase preset, or PPFD loop.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "Manual max %",
                default_display: "Manual max %",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "light mode ppfd select.alpha_light_mode",
                entity_control: {
                  entity_id: "select.alpha_light_mode",
                  domain: "select",
                  options: [
                    { value: "manual_percent", label: "Manual max %" },
                    { value: "phase_preset", label: "Phase preset %" },
                    { value: "ppfd_target", label: "PPFD target loop" },
                  ],
                  disabled_in_registry: false,
                },
              },
              {
                id: "entry_alpha:sunrise_ramp_duration",
                key: "sunrise_ramp_duration",
                group: "light_photoperiod",
                label: "Sunrise / sunset ramp",
                description: "Minutes spent smoothly dimming up and down.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "20 min",
                default_display: "20 min",
                unit: "min",
                is_modified: false,
                is_expert: true,
                requires_reload: false,
                effective_hint: "Disabled by default in HA.",
                effective_tone: "info",
                keywords: "sunrise ramp sonnenaufgang number.alpha_ramp",
                entity_control: {
                  entity_id: "number.alpha_ramp",
                  domain: "number",
                  min: 0,
                  max: 90,
                  step: 5,
                  unit: "min",
                  disabled_in_registry: true,
                },
              },
            ],
          },
          {
            key: "quiet_hours",
            title: "Quiet Hours",
            icon: "mdi:weather-night",
            configured: true,
            modified_count: 1,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "entry_alpha:quiet_hours_enabled",
                key: "quiet_hours_enabled",
                group: "quiet_hours",
                label: "Quiet-hours schedule",
                description: "Arms scheduled quiet fan speed caps.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "On",
                default_display: "Off",
                is_modified: true,
                is_expert: false,
                requires_reload: false,
                effective_hint: "Armed · next window starts at 22:00.",
                effective_tone: "ok",
                keywords: "quiet hours nachtruhe switch.alpha_quiet",
                entity_control: {
                  entity_id: "switch.alpha_quiet",
                  domain: "switch",
                  disabled_in_registry: false,
                },
              },
            ],
          },
          {
            key: "irrigation",
            title: "Irrigation Zones",
            icon: "mdi:watering-can-outline",
            configured: true,
            modified_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "entry_alpha:irr:z1:mode",
                key: "irrigation_zone_mode",
                group: "irrigation",
                label: "Actuator, substrate & mode",
                description: "Valve entity, substrate preset, and mode.",
                source: "subentry",
                source_label: "Sub-entry",
                menu_path: "Integration → Irrigation Zone sub-entry",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "Zone 1 Valve · Coco · Moisture autopilot",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "irrigation bewässerung coco",
                sub_block_id: "z1",
                sub_block_label: "Coco Zone 1",
              },
            ],
          },
          {
            key: "curing",
            title: "Curing Containers",
            icon: "mdi:jar-outline",
            configured: false,
            modified_count: 0,
            add_hint: "No curing containers configured.",
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [],
          },
        ],
      },
      {
        entry_id: "entry_beta",
        name: "Tent Beta",
        phase: "drying",
        phase_label: "Drying (60/60)",
        operating_mode: "standby",
        operating_mode_label: "Standby",
        modified_count: 0,
        groups: [
          {
            key: "auxiliary_safety",
            title: "Auxiliary Sensors, Energy & Safety",
            icon: "mdi:shield-check-outline",
            configured: true,
            modified_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "entry_beta:manual_hold_minutes",
                key: "manual_hold_minutes",
                group: "auxiliary_safety",
                label: "Manual override hold",
                description: "Minutes KrautControl yields after manual change.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure → Climate, Light & Dashboard",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "30 min",
                default_display: "30 min",
                unit: "min",
                is_modified: false,
                is_expert: true,
                requires_reload: false,
                keywords: "manual hold haltezeit",
              },
            ],
          },
        ],
      },
    ],
    server_now_utc: "2026-06-15T12:00:00+00:00",
    ...overrides,
  };
}

test("settings helpers cover admin guard, number clamping, live readers, and sub-block grouping", () => {
  assert.equal(
    isAdminAccessBlocked({ user: { is_admin: false }, callWS: async () => ({}) as never }, null),
    true,
  );
  assert.equal(
    isAdminAccessBlocked({ user: { is_admin: true }, callWS: async () => ({}) as never }, null),
    false,
  );
  assert.equal(isAdminAccessBlocked(null, "Unauthorized"), true);
  assert.equal(isAdminAccessBlocked(null, "Network timeout"), false);

  assert.equal(clampAndRoundNumber(0.15000000000002, -0.5, 0.5, 0.05), 0.15);
  assert.equal(clampAndRoundNumber(120, 20, 100, 5), 100);
  assert.equal(clampAndRoundNumber(-10, 20, 100, 5), 20);

  const numCtrl = { entity_id: "number.x", domain: "number" as const, min: 0, max: 100, step: 5 };
  assert.equal(
    readLiveNumberValue(
      { states: { "number.x": { state: "65" } }, callWS: async () => ({}) as never },
      numCtrl,
      "80%",
    ),
    65,
  );
  assert.equal(
    readLiveNumberValue(
      { states: { "number.x": { state: "unavailable" } }, callWS: async () => ({}) as never },
      numCtrl,
      "80,5\u00a0%",
    ),
    80.5,
  );
  assert.equal(readLiveNumberValue(null, numCtrl, "none"), null);

  const swCtrl = { entity_id: "switch.x", domain: "switch" as const };
  assert.equal(
    readLiveSwitchState(
      { states: { "switch.x": { state: "on" } }, callWS: async () => ({}) as never },
      swCtrl,
      "Off",
    ),
    true,
  );
  assert.equal(
    readLiveSwitchState(
      { states: { "switch.x": { state: "off" } }, callWS: async () => ({}) as never },
      swCtrl,
      "On",
    ),
    false,
  );
  assert.equal(readLiveSwitchState(null, swCtrl, "An"), true);

  const selCtrl = {
    entity_id: "select.x",
    domain: "select" as const,
    options: [
      { value: "manual_percent", label: "Manual max %" },
      { value: "ppfd_target", label: "PPFD target loop" },
    ],
  };
  assert.equal(
    readLiveSelectValue(
      { states: { "select.x": { state: "ppfd_target" } }, callWS: async () => ({}) as never },
      selCtrl,
      "Manual max %",
    ),
    "ppfd_target",
  );
  assert.equal(readLiveSelectValue(null, selCtrl, "PPFD target loop"), "ppfd_target");
  assert.equal(readLiveSelectValue(null, selCtrl, "Unmatched"), "manual_percent");

  const payload = makeCatalogPayload();
  const rows = payload.growboxes[0].groups.flatMap((g) => g.rows);
  const counts = countSettingsRows(rows);
  assert.equal(counts.total, 6);
  assert.equal(counts.modified, 2);
  assert.equal(counts.live, 4);
  assert.equal(counts.expert, 1);

  const blocks = groupRowsBySubBlock(rows);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].id, null);
  assert.equal(blocks[1].label, "Coco Zone 1");
});

test("kraut-control-settings-card blocks non-admin users without calling WS and handles server Unauthorized", async () => {
  let wsCalls = 0;
  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card", language: "de" });
  document.body.appendChild(card);

  try {
    card.hass = {
      language: "de",
      user: { id: "guest", is_admin: false },
      callWS: async <T>() => {
        wsCalls += 1;
        return {} as T;
      },
    };
    await settle(card);
    assert.equal(wsCalls, 0);
    const notice = card.shadowRoot?.querySelector("[data-admin-blocked]");
    assert.ok(notice);
    assert.ok(notice.textContent?.includes("Administratorrechte erforderlich"));

    // When hass.user is absent, server Unauthorized error still renders calm admin notice
    card.setConfig({ type: "custom:kraut-control-settings-card", language: "en" });
    card.hass = {
      language: "en",
      callWS: async () => {
        wsCalls += 1;
        throw { code: "unauthorized", message: "Unauthorized" };
      },
    };
    await settle(card);
    assert.equal(wsCalls, 1);
    const enNotice = card.shadowRoot?.querySelector("[data-admin-blocked]");
    assert.ok(enNotice);
    assert.ok(enNotice.textContent?.includes("Administrator access required"));
  } finally {
    card.remove();
  }
});

test("kraut-control-settings-card supports master-detail rail, scope selector, synonym search, expert toggle, inline editing, more-info, deep links, and error recovery", async () => {
  const payload = makeCatalogPayload();
  const serviceCalls: Array<{ domain: string; service: string; data: Record<string, unknown> }> =
    [];
  let failNextService = false;
  let wsShouldFail = true;

  const card = new KrautControlSettingsCard();
  assert.equal(KrautControlSettingsCard.getStubConfig().type, "custom:kraut-control-settings-card");
  assert.ok(
    Array.isArray((KrautControlSettingsCard.getConfigForm() as { schema: unknown[] }).schema),
  );
  assert.equal(card.getCardSize(), 6);
  assert.deepEqual(card.getGridOptions(), { columns: "full", rows: "auto", min_columns: 6 });

  card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
  document.body.appendChild(card);

  const hass: HomeAssistant = {
    language: "en",
    user: { id: "admin", is_admin: true },
    states: {
      "number.alpha_max_exhaust": { state: "80" },
      "switch.alpha_quiet": { state: "on" },
      "select.alpha_light_mode": { state: "manual_percent" },
    },
    callWS: async <T>() => {
      if (wsShouldFail) {
        throw new Error("backend unavailable");
      }
      return payload as unknown as T;
    },
    callService: async (domain, service, data) => {
      if (failNextService) {
        failNextService = false;
        throw new Error("write rejected");
      }
      serviceCalls.push({ domain, service, data: data || {} });
    },
  };

  try {
    // 1. Generic error box + Retry button recovers cleanly
    card.hass = hass;
    await settle(card);
    const errBox = card.shadowRoot?.querySelector(".kc-error-box");
    assert.ok(errBox);
    wsShouldFail = false;
    (errBox.querySelector("button") as HTMLButtonElement).click();
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector(".kc-error-box"), null);

    // 2. Opens focused on first growbox (`entry_alpha`) with Master-Detail rail, Tier-1 active-limits banner, and collapsed unconfigured modules
    const root = card.shadowRoot!;
    assert.ok(root.querySelector('[data-tier-section="entry_alpha"]'));
    assert.equal(root.querySelector('[data-tier-section="global"]'), null);
    assert.equal(root.querySelector('[data-tier-section="entry_beta"]'), null);
    assert.ok(root.querySelector('[data-unconfigured-group="curing"]'));
    assert.ok(root.querySelector("[data-active-limits-banner]"));
    assert.ok(root.querySelector('[data-nav-tab="limits"]'));
    assert.ok(root.querySelector('[data-nav-tab="changed"]'));
    // Default category in rail order is `light_photoperiod` (1 non-expert row visible; `sunrise_ramp_duration` is hidden behind Expert toggle)
    assert.ok(root.querySelector('[data-row-key="light_intensity_mode"]'));
    assert.equal(root.querySelector('[data-row-key="sunrise_ramp_duration"]'), null);
    // Inline editable row omits redundant source badge & menu-path subline
    assert.equal(root.querySelector(".sh-row .sh-menu-path"), null);

    // 3. Opt-in Expert toggle reveals expert & HA-disabled rows in the active category
    const expertBtn = root.querySelector<HTMLButtonElement>("[data-expert-toggle]")!;
    assert.equal(expertBtn.getAttribute("aria-pressed"), "false");
    expertBtn.click();
    await card.updateComplete;
    assert.equal(expertBtn.getAttribute("aria-pressed"), "true");
    assert.ok(root.querySelector('[data-row-key="sunrise_ramp_duration"]'));

    // 4. Scope selector switches cleanly between Global, Tent Beta (expert-only notice), and Tent Alpha
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    scopeSel.value = "global";
    scopeSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.ok(root.querySelector('[data-tier-section="global"]'));
    assert.equal(root.querySelector('[data-tier-section="entry_alpha"]'), null);

    // Disable expert toggle and inspect Tent Beta (whose only row is expert) -> inline prompt
    expertBtn.click();
    await card.updateComplete;
    scopeSel.value = "entry_beta";
    scopeSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.ok(root.querySelector('[data-tier-section="entry_beta"]'));
    assert.ok(root.querySelector("[data-expert-only-notice]"));
    (root.querySelector("[data-enable-expert-inline]") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-row-key="manual_hold_minutes"]'));

    // Return to Tent Alpha
    scopeSel.value = "entry_alpha";
    scopeSel.dispatchEvent(new Event("change"));
    await card.updateComplete;

    // 5. Smart Views: Active limits & Changed, plus rail category switching (Irrigation sub-block)
    (root.querySelector('[data-nav-tab="limits"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-smart-view="limits"]'));
    assert.equal(root.querySelectorAll(".sh-row").length, 1);
    assert.ok(root.querySelector('[data-row-key="max_exhaust_speed"]'));
    // Banner hides itself while already viewing the Active limits Smart View
    assert.equal(root.querySelector("[data-active-limits-banner]"), null);

    (root.querySelector('[data-nav-tab="changed"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-smart-view="changed"]'));
    assert.equal(root.querySelectorAll(".sh-row").length, 2);
    // Modified inline row shows Default caption directly on the control
    assert.ok(
      root
        .querySelector('[data-row-key="max_exhaust_speed"] [data-default-caption]')
        ?.textContent?.includes("100%"),
    );

    (root.querySelector('[data-nav-tab="group:irrigation"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-subblock="z1"]'));

    // 6. Tier-1 Active Limits Banner 1-click jump switches directly to the limiting group & row
    (root.querySelector('[data-jump-limit="max_exhaust_speed"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-group-key="exhaust"]'));
    assert.ok(root.querySelector('[data-row-key="max_exhaust_speed"]'));
    assert.ok(root.querySelector("[data-hardware-section]"));

    // 7. Global search across all growboxes & global (German synonym "nachtruhe" and entity_id)
    const search = root.querySelector<HTMLInputElement>("[data-settings-search]")!;
    search.value = "nachtruhe";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.ok(root.querySelector("[data-search-results]"));
    assert.equal(root.querySelectorAll(".sh-row").length, 1);
    assert.ok(root.querySelector('[data-row-key="quiet_hours_enabled"]'));

    // Unmatched search shows empty state + 1-click reset
    search.value = "zzz_unmatched_setting";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.ok(root.querySelector("[data-no-matches]"));
    (root.querySelector("[data-reset-filters]") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-group-key="exhaust"]'));

    // Clear search icon button returns cleanly to active category
    search.value = "abluft";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".sh-row").length, 2);
    (root.querySelector("[data-search-clear]") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-group-key="exhaust"]'));

    // 8. Inline edits: number increment/decrement/direct input, switch toggle, select change
    (root.querySelector('[data-step-dec="number.alpha_max_exhaust"]') as HTMLButtonElement).click();
    await settle(card);
    assert.deepEqual(serviceCalls.at(-1), {
      domain: "number",
      service: "set_value",
      data: { entity_id: "number.alpha_max_exhaust", value: 75 },
    });

    (root.querySelector('[data-step-inc="number.alpha_max_exhaust"]') as HTMLButtonElement).click();
    await settle(card);
    assert.deepEqual(serviceCalls.at(-1), {
      domain: "number",
      service: "set_value",
      data: { entity_id: "number.alpha_max_exhaust", value: 85 },
    });

    const numInput = root.querySelector<HTMLInputElement>(
      '[data-inline-number="number.alpha_max_exhaust"]',
    )!;
    numInput.value = "120";
    numInput.dispatchEvent(new Event("change"));
    await settle(card);
    // Clamped to max=100
    assert.deepEqual(serviceCalls.at(-1), {
      domain: "number",
      service: "set_value",
      data: { entity_id: "number.alpha_max_exhaust", value: 100 },
    });

    // Flow-backed deep link inside Hardware & Integration triggers SPA location-changed
    let locationChanged = false;
    const onLoc = () => {
      locationChanged = true;
    };
    window.addEventListener("location-changed", onLoc);
    try {
      (root.querySelector('[data-deep-link="exhaust_fan"]') as HTMLAnchorElement).click();
      assert.equal(locationChanged, true);
      assert.equal(window.location.pathname, "/config/integrations/integration/kraut_control");
    } finally {
      window.removeEventListener("location-changed", onLoc);
    }

    // Switch to Quiet Hours category for switch edit & error alert test
    (root.querySelector('[data-nav-tab="group:quiet_hours"]') as HTMLButtonElement).click();
    await card.updateComplete;
    (root.querySelector('[data-inline-switch="switch.alpha_quiet"]') as HTMLButtonElement).click();
    await settle(card);
    assert.deepEqual(serviceCalls.at(-1), {
      domain: "switch",
      service: "turn_off",
      data: { entity_id: "switch.alpha_quiet" },
    });

    // 9. Service failure shows dismissible error alert
    failNextService = true;
    (root.querySelector('[data-inline-switch="switch.alpha_quiet"]') as HTMLButtonElement).click();
    await settle(card);
    const alertEl = root.querySelector(".kc-alert.is-error");
    assert.ok(alertEl);
    assert.ok(alertEl.textContent?.includes("write rejected"));
    (alertEl.querySelector("button") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelector(".kc-alert.is-error"), null);

    // 10. more-info icon button & disabled-by-default entity CTA dispatch hass-more-info
    const moreInfoIds: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });
    (root.querySelector('[data-more-info="switch.alpha_quiet"]') as HTMLButtonElement).click();

    (root.querySelector('[data-nav-tab="group:light_photoperiod"]') as HTMLButtonElement).click();
    await card.updateComplete;
    const sel = root.querySelector<HTMLSelectElement>(
      '[data-inline-select="select.alpha_light_mode"]',
    )!;
    sel.value = "ppfd_target";
    sel.dispatchEvent(new Event("change"));
    await settle(card);
    assert.deepEqual(serviceCalls.at(-1), {
      domain: "select",
      service: "select_option",
      data: { entity_id: "select.alpha_light_mode", option: "ppfd_target" },
    });

    (root.querySelector('[data-open-entity="number.alpha_ramp"]') as HTMLButtonElement).click();
    assert.deepEqual(moreInfoIds, ["switch.alpha_quiet", "number.alpha_ramp"]);
  } finally {
    card.remove();
  }
});

test("settings export/import helpers cover confirmation rules, display formatting, filenames, and JSON parsing", () => {
  assert.equal(buildExportFilename("Flower Tent #1!"), "kraut-control-settings-flower-tent-1.json");
  assert.equal(buildExportFilename("Blüte Zelt #1"), "kraut-control-settings-blute-zelt-1.json");
  assert.equal(buildExportFilename("!!!"), "kraut-control-settings-growbox.json");

  assert.deepEqual(parseImportJson('{"a": 1}'), { ok: true, data: { a: 1 } });
  assert.deepEqual(parseImportJson("   ", "en"), { ok: false, error: "Empty JSON input." });
  assert.deepEqual(parseImportJson("   ", "de"), { ok: false, error: "Leere JSON-Eingabe." });
  assert.deepEqual(parseImportJson("[1, 2]", "en"), {
    ok: false,
    error: "Expected a JSON object ({ ... }).",
  });
  assert.deepEqual(parseImportJson("[1, 2]", "de"), {
    ok: false,
    error: "JSON-Objekt ({ ... }) erwartet.",
  });
  assert.equal(parseImportJson("{bad json").ok, false);

  assert.equal(
    formatOptionCandidateDisplay(
      {
        value_type: "bool",
        raw_value: false,
        default_value: false,
        mid_run_risky: false,
        scope: "growbox",
      },
      true,
      "On",
      "Off",
    ),
    "On",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        value_type: "select",
        raw_value: "average",
        default_value: "average",
        options: [{ value: "worst_case", label: "Worst-case conservative" }],
        mid_run_risky: true,
        scope: "growbox",
      },
      "worst_case",
      "On",
      "Off",
    ),
    "Worst-case conservative",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        value_type: "time",
        raw_value: "22:00",
        default_value: "22:00",
        mid_run_risky: false,
        scope: "growbox",
      },
      "21:30:00",
      "On",
      "Off",
    ),
    "21:30",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        value_type: "number",
        raw_value: 10,
        default_value: 10,
        unit: "%",
        mid_run_risky: true,
        scope: "growbox",
      },
      15,
      "On",
      "Off",
    ),
    "15%",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        value_type: "int",
        raw_value: 30,
        default_value: 30,
        unit: "min",
        mid_run_risky: false,
        scope: "growbox",
      },
      45,
      "On",
      "Off",
    ),
    "45 min",
  );
  assert.equal(
    rowNeedsConfirmation({
      id: "r1",
      key: "fusion_strategy",
      group: "sensors_placement",
      label: "Fusion",
      description: "",
      source: "options",
      source_label: "Options",
      menu_path: "",
      deep_link: "",
      value_display: "Average",
      is_modified: false,
      is_expert: true,
      requires_reload: false,
      keywords: "",
      option_control: {
        value_type: "select",
        raw_value: "average",
        default_value: "average",
        mid_run_risky: true,
        scope: "growbox",
      },
    }),
    true,
  );
});

test("kraut-control-settings-card handles inline option edits, mid-run/reload confirm bar, per-row resets, and export/import drawer", async () => {
  const wsCalls: Array<Record<string, unknown>> = [];
  const serviceCalls: Array<{ domain: string; service: string; data: Record<string, unknown> }> =
    [];

  const payload = makeCatalogPayload({
    growboxes: [
      {
        entry_id: "entry_stage2",
        name: "Edit Flow Tent",
        phase: "early_flower",
        phase_label: "Early / Mid Flower",
        operating_mode: "autopilot",
        operating_mode_label: "Autopilot",
        modified_count: 3,
        groups: [
          {
            key: "sensors_placement",
            title: "Sensors & Placement",
            icon: "mdi:thermometer-lines",
            configured: true,
            modified_count: 1,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "entry_stage2:fusion_strategy",
                key: "fusion_strategy",
                group: "sensors_placement",
                label: "Sensor fusion strategy",
                description: "How probes combine.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "Worst-case conservative",
                default_display: "Average",
                is_modified: true,
                is_expert: true,
                requires_reload: false,
                keywords: "fusion",
                entry_id: "entry_stage2",
                can_reset: true,
                option_control: {
                  value_type: "select",
                  raw_value: "worst_case",
                  default_value: "average",
                  options: [
                    { value: "average", label: "Average" },
                    { value: "canopy_priority", label: "Canopy priority" },
                    { value: "worst_case", label: "Worst-case conservative" },
                  ],
                  mid_run_risky: true,
                  scope: "growbox",
                },
              },
            ],
          },
          {
            key: "quiet_hours",
            title: "Quiet Hours",
            icon: "mdi:weather-night",
            configured: true,
            modified_count: 2,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "entry_stage2:quiet_hours_enabled",
                key: "quiet_hours_enabled",
                group: "quiet_hours",
                label: "Quiet-hours schedule",
                description: "Arms quiet window.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "On",
                default_display: "Off",
                is_modified: true,
                is_expert: false,
                requires_reload: false,
                keywords: "quiet",
                entry_id: "entry_stage2",
                can_reset: true,
                entity_control: {
                  entity_id: "switch.s2_quiet",
                  domain: "switch",
                  disabled_in_registry: false,
                  default_value: false,
                },
              },
              {
                id: "entry_stage2:quiet_hours_start",
                key: "quiet_hours_start",
                group: "quiet_hours",
                label: "Quiet-hours start",
                description: "Start time.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "21:30",
                default_display: "22:00",
                is_modified: true,
                is_expert: false,
                requires_reload: false,
                keywords: "quiet start",
                entry_id: "entry_stage2",
                can_reset: true,
                option_control: {
                  value_type: "time",
                  raw_value: "21:30",
                  default_value: "22:00",
                  mid_run_risky: false,
                  scope: "growbox",
                },
              },
              {
                id: "entry_stage2:quiet_max_fan_pct",
                key: "quiet_max_fan_pct",
                group: "quiet_hours",
                label: "Quiet max exhaust",
                description: "Max fan during quiet hours.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "50%",
                default_display: "50%",
                unit: "%",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "quiet fan",
                entry_id: "entry_stage2",
                can_reset: false,
                option_control: {
                  value_type: "number",
                  raw_value: 50,
                  default_value: 50,
                  min: 10,
                  max: 100,
                  step: 5,
                  unit: "%",
                  mid_run_risky: false,
                  scope: "growbox",
                },
              },
              {
                id: "entry_stage2:propagation_dome_used",
                key: "propagation_dome_used",
                group: "quiet_hours",
                label: "Propagation dome used",
                description: "Dome toggle.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "Off",
                default_display: "Off",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "dome",
                entry_id: "entry_stage2",
                can_reset: false,
                option_control: {
                  value_type: "bool",
                  raw_value: false,
                  default_value: false,
                  mid_run_risky: false,
                  scope: "growbox",
                },
              },
              {
                id: "entry_stage2:manual_hold_minutes",
                key: "manual_hold_minutes",
                group: "quiet_hours",
                label: "Manual override hold",
                description: "Hold duration.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "30 min",
                default_display: "30 min",
                unit: "min",
                is_modified: false,
                is_expert: true,
                requires_reload: true,
                keywords: "hold",
                entry_id: "entry_stage2",
                can_reset: false,
                option_control: {
                  value_type: "int",
                  raw_value: 30,
                  default_value: 30,
                  min: 0,
                  max: 240,
                  step: 5,
                  unit: "min",
                  mid_run_risky: false,
                  scope: "growbox",
                },
              },
            ],
          },
        ],
      },
    ],
  });

  const exportResp: SettingsExportPayload = {
    schema_version: 1,
    exported_at_utc: "2026-06-15T12:00:00+00:00",
    growbox: "Edit Flow Tent",
    entry_id: "entry_stage2",
    diff_count: 2,
    diff: { fusion_strategy: "worst_case", quiet_hours_start: "21:30" },
    all_settings: { fusion_strategy: "worst_case", quiet_hours_start: "21:30" },
  };

  let nextImportResp: SettingsImportResultPayload = {
    ok: true,
    dry_run: true,
    entry_id: "entry_stage2",
    applied_count: 0,
    skipped_keys: ["temp_sensors"],
    invalid_keys: {},
    changes: [
      {
        key: "fusion_strategy",
        label: "Sensor fusion strategy",
        current_display: "Worst-case conservative",
        next_display: "Average",
        mid_run_risky: true,
        requires_reload: false,
      },
    ],
    requires_reload: false,
    has_mid_run_risky: true,
  };

  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
  document.body.appendChild(card);

  const copiedTexts: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copiedTexts.push(text);
      },
    },
  });

  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:mock";
  URL.revokeObjectURL = () => {};

  try {
    card.hass = {
      language: "en",
      user: { id: "admin", is_admin: true },
      states: { "switch.s2_quiet": { state: "on" } },
      callService: async (domain, service, data) => {
        serviceCalls.push({ domain, service, data: data || {} });
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/settings_catalog") {
          return payload as unknown as T;
        }
        if (msg.type === "kraut_control/update_setting") {
          const res: SettingsUpdateResultPayload = {
            ok: true,
            entry_id: String(msg.entry_id || "global"),
            key: String(msg.key),
            value: (msg.value as string | number | boolean) ?? "default",
            reloaded: msg.key === "manual_hold_minutes",
          };
          return res as unknown as T;
        }
        if (msg.type === "kraut_control/export_settings") {
          return exportResp as unknown as T;
        }
        if (msg.type === "kraut_control/import_settings") {
          return {
            ...nextImportResp,
            dry_run: Boolean(msg.dry_run),
            applied_count: msg.dry_run ? 0 : nextImportResp.changes.length,
          } as unknown as T;
        }
        return {} as T;
      },
    };
    await settle(card);
    const root = card.shadowRoot!;
    const updateCalls = () => wsCalls.filter((c) => c.type === "kraut_control/update_setting");

    // 1. Safe non-risky option edits fire update_setting immediately (bool, time, number stepper)
    (
      root.querySelector('[data-option-switch="propagation_dome_used"]') as HTMLButtonElement
    ).click();
    await settle(card);
    assert.deepEqual(updateCalls().at(-1), {
      type: "kraut_control/update_setting",
      key: "propagation_dome_used",
      reset: false,
      entry_id: "entry_stage2",
      value: true,
    });

    const timeInput = root.querySelector<HTMLInputElement>(
      '[data-option-time="quiet_hours_start"]',
    )!;
    timeInput.value = "22:15";
    timeInput.dispatchEvent(new Event("change"));
    await settle(card);
    assert.equal(updateCalls().at(-1)?.key, "quiet_hours_start");
    assert.equal(updateCalls().at(-1)?.value, "22:15");

    (root.querySelector('[data-option-inc="quiet_max_fan_pct"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(updateCalls().at(-1)?.key, "quiet_max_fan_pct");
    assert.equal(updateCalls().at(-1)?.value, 55);

    // 2. Per-row reset on live entity calls HA service with default_value, and on safe option calls update_setting(reset=true)
    (root.querySelector('[data-reset-row="quiet_hours_enabled"]') as HTMLButtonElement).click();
    await settle(card);
    assert.deepEqual(serviceCalls.at(-1), {
      domain: "switch",
      service: "turn_off",
      data: { entity_id: "switch.s2_quiet" },
    });

    (root.querySelector('[data-reset-row="quiet_hours_start"]') as HTMLButtonElement).click();
    await settle(card);
    assert.deepEqual(updateCalls().at(-1), {
      type: "kraut_control/update_setting",
      key: "quiet_hours_start",
      reset: true,
      entry_id: "entry_stage2",
    });

    // 3. Mid-run risky option edit in Sensors & Placement opens inline confirmation bar; Cancel aborts, Apply commits
    (root.querySelector('[data-nav-tab="group:sensors_placement"]') as HTMLButtonElement).click();
    await card.updateComplete;
    const beforeRiskyCount = updateCalls().length;
    const fusionSel = root.querySelector<HTMLSelectElement>(
      '[data-option-select="fusion_strategy"]',
    )!;
    fusionSel.value = "canopy_priority";
    fusionSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(updateCalls().length, beforeRiskyCount);
    assert.ok(root.querySelector('[data-confirm-bar="fusion_strategy"]'));

    (root.querySelector("[data-confirm-cancel]") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-confirm-bar="fusion_strategy"]'), null);
    assert.equal(updateCalls().length, beforeRiskyCount);

    // Trigger reset on mid-run risky row -> confirm bar -> Apply
    (root.querySelector('[data-reset-row="fusion_strategy"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-confirm-bar="fusion_strategy"]'));
    (root.querySelector("[data-confirm-apply]") as HTMLButtonElement).click();
    await settle(card);
    assert.deepEqual(updateCalls().at(-1), {
      type: "kraut_control/update_setting",
      key: "fusion_strategy",
      reset: true,
      entry_id: "entry_stage2",
    });

    // Reload-required expert option edit in Quiet Hours opens confirm bar with reload note
    (root.querySelector('[data-nav-tab="group:quiet_hours"]') as HTMLButtonElement).click();
    await card.updateComplete;
    (root.querySelector("[data-expert-toggle]") as HTMLButtonElement).click();
    await card.updateComplete;
    (root.querySelector('[data-option-inc="manual_hold_minutes"]') as HTMLButtonElement).click();
    await card.updateComplete;
    const holdBar = root.querySelector('[data-confirm-bar="manual_hold_minutes"]');
    assert.ok(holdBar);
    assert.ok(holdBar.textContent?.includes("Reloads"));
    (holdBar.querySelector("[data-confirm-apply]") as HTMLButtonElement).click();
    await settle(card);
    assert.equal(updateCalls().at(-1)?.key, "manual_hold_minutes");
    assert.equal(updateCalls().at(-1)?.value, 35);

    // 4. Export / Import Drawer: opens on demand, copies & downloads JSON, previews & applies import
    assert.equal(root.querySelector('[data-portability-drawer="entry_stage2"]'), null);
    (root.querySelector('[data-portability-toggle="entry_stage2"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-portability-drawer="entry_stage2"]'));
    assert.ok(root.querySelector("[data-export-summary]")?.textContent?.includes("2 modified"));

    (root.querySelector("[data-export-copy]") as HTMLButtonElement).click();
    await settle(card);
    assert.equal(copiedTexts.length, 1);
    assert.ok(copiedTexts[0].includes('"fusion_strategy"'));

    (root.querySelector("[data-export-download]") as HTMLButtonElement).click();

    // Invalid JSON shows inline parse error
    const ta = root.querySelector<HTMLTextAreaElement>("[data-import-textarea]")!;
    ta.value = "{broken";
    ta.dispatchEvent(new Event("input"));
    await card.updateComplete;
    (root.querySelector("[data-import-preview-btn]") as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector("[data-import-error]"));

    // Valid JSON runs dry_run preview -> renders diff table + skipped note -> Apply runs dry_run=false
    ta.value = JSON.stringify({ fusion_strategy: "average", temp_sensors: ["sensor.x"] });
    ta.dispatchEvent(new Event("input"));
    await card.updateComplete;
    (root.querySelector("[data-import-preview-btn]") as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector("[data-import-diff-table]"));
    assert.ok(root.querySelector("[data-import-skipped]")?.textContent?.includes("temp_sensors"));
    assert.ok(root.querySelector('[data-diff-key="fusion_strategy"]'));

    (root.querySelector("[data-import-apply-btn]") as HTMLButtonElement).click();
    await settle(card);
    // Risky/reloading preview requires explicit warning confirmation before calling apply
    assert.ok(root.querySelector("[data-import-confirm-bar]"));
    assert.equal(
      wsCalls.find((c) => c.type === "kraut_control/import_settings" && c.dry_run === false),
      undefined,
    );
    (root.querySelector("[data-import-confirm-apply]") as HTMLButtonElement).click();
    await settle(card);
    const applyCall = wsCalls.find(
      (c) => c.type === "kraut_control/import_settings" && c.dry_run === false,
    );
    assert.ok(applyCall);

    // Invalid validation response blocks Apply button and lists invalid keys
    nextImportResp = {
      ok: false,
      dry_run: true,
      entry_id: "entry_stage2",
      applied_count: 0,
      skipped_keys: [],
      invalid_keys: { quiet_max_fan_pct: "out_of_range" },
      changes: [],
      requires_reload: false,
      has_mid_run_risky: false,
    };
    ta.value = JSON.stringify({ quiet_max_fan_pct: 999 });
    ta.dispatchEvent(new Event("input"));
    await card.updateComplete;
    (root.querySelector("[data-import-preview-btn]") as HTMLButtonElement).click();
    await settle(card);
    assert.ok(
      root
        .querySelector("[data-import-invalid]")
        ?.textContent?.includes("Value is outside the allowed range."),
    );
    assert.equal(root.querySelector("[data-import-apply-btn]"), null);

    // Toggle closes drawer cleanly
    (root.querySelector('[data-portability-toggle="entry_stage2"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-portability-drawer="entry_stage2"]'), null);
  } finally {
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
    card.remove();
  }
});

test("kraut-control-settings-card renders not-found empty state cleanly", async () => {
  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card", growbox: "Missing" });
  document.body.appendChild(card);
  try {
    card.hass = {
      language: "en",
      user: { is_admin: true },
      callWS: async <T>() =>
        ({
          found: false,
          language: "en",
          scope: "all",
          integration_url: "/config/integrations/integration/kraut_control",
          growboxes: [],
          empty_message: "No growbox matching Missing.",
        }) as unknown as T,
    };
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector(".kc-empty-state")?.textContent?.includes("Missing"));
  } finally {
    card.remove();
  }
});

test("kraut-control-settings-card snaps DOM inputs back on confirm cancel and falls back if selected growbox disappears", async () => {
  const catalogA = makeCatalogPayload();
  const entryA = catalogA.growboxes[0];
  entryA.groups[0].rows.push({
    id: `${entryA.entry_id}:fusion_strategy`,
    key: "fusion_strategy",
    group: "sensors_placement",
    label: "Sensor fusion strategy",
    description: "Fusion.",
    source: "options",
    source_label: "Options",
    menu_path: "Configure",
    deep_link: "/config/integrations/integration/kraut_control",
    value_display: "Average",
    default_display: "Average",
    is_modified: false,
    is_expert: true,
    requires_reload: false,
    keywords: "fusion",
    entry_id: entryA.entry_id,
    can_reset: false,
    option_control: {
      value_type: "select",
      raw_value: "average",
      default_value: "average",
      mid_run_risky: true,
      scope: "growbox",
      options: [
        { value: "average", label: "Average" },
        { value: "median", label: "Median" },
      ],
    },
  });
  entryA.groups[0].rows.push({
    id: `${entryA.entry_id}:manual_hold_minutes`,
    key: "manual_hold_minutes",
    group: "sensors_placement",
    label: "Manual override hold",
    description: "Hold.",
    source: "options",
    source_label: "Options",
    menu_path: "Configure",
    deep_link: "/config/integrations/integration/kraut_control",
    value_display: "30 min",
    default_display: "30 min",
    is_modified: false,
    is_expert: true,
    requires_reload: true,
    keywords: "hold",
    entry_id: entryA.entry_id,
    can_reset: false,
    option_control: {
      value_type: "int",
      raw_value: 30,
      default_value: 30,
      min: 0,
      max: 240,
      step: 5,
      unit: "min",
      mid_run_risky: false,
      scope: "growbox",
    },
  });

  const pushCbs: Array<(payload: SettingsCatalogPayload) => void> = [];
  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card" });
  document.body.appendChild(card);
  try {
    card.hass = {
      language: "en",
      user: { is_admin: true },
      connection: {
        subscribeMessage: async (cb) => {
          const typedCb = cb as (payload: SettingsCatalogPayload) => void;
          pushCbs.push(typedCb);
          typedCb(catalogA);
          return () => {};
        },
      },
      callWS: async <T>() => catalogA as unknown as T,
    };
    await settle(card);
    const root = card.shadowRoot!;

    // Navigate to Exhaust group (where the test appended fusion_strategy & manual_hold_minutes) and show experts
    (root.querySelector('[data-nav-tab="group:exhaust"]') as HTMLButtonElement).click();
    (root.querySelector("[data-expert-toggle]") as HTMLButtonElement).click();
    await card.updateComplete;

    // 1. Mutate mid-run-risky select -> confirm bar opens -> Cancel snaps DOM select back
    const sel = root.querySelector<HTMLSelectElement>('[data-option-select="fusion_strategy"]')!;
    assert.equal(sel.value, "average");
    sel.value = "median";
    sel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(sel.value, "median");
    const selBar = root.querySelector('[data-confirm-bar="fusion_strategy"]')!;
    (selBar.querySelector("[data-confirm-cancel]") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-confirm-bar="fusion_strategy"]'), null);
    assert.equal(sel.value, "average");

    // 2. Mutate reload-required number input -> confirm bar opens -> Cancel snaps DOM input back
    const numInput = root.querySelector<HTMLInputElement>(
      '[data-option-number="manual_hold_minutes"]',
    )!;
    assert.equal(numInput.value, "30");
    numInput.value = "60";
    numInput.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(numInput.value, "60");
    const numBar = root.querySelector('[data-confirm-bar="manual_hold_minutes"]')!;
    (numBar.querySelector("[data-confirm-cancel]") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(numInput.value, "30");

    // 3. Select a specific growbox scope, then push a catalog where that growbox is gone -> falls back cleanly
    const box2Id = catalogA.growboxes[1].entry_id;
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    scopeSel.value = box2Id;
    scopeSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.ok(root.querySelector(`[data-tier-section="${box2Id}"]`));
    assert.equal(root.querySelector(`[data-tier-section="${entryA.entry_id}"]`), null);

    const updatedCatalog: SettingsCatalogPayload = {
      ...catalogA,
      growboxes: [entryA],
    };
    pushCbs[0]?.(updatedCatalog);
    await card.updateComplete;
    assert.ok(root.querySelector(`[data-tier-section="${entryA.entry_id}"]`));
    assert.equal(scopeSel.value, entryA.entry_id);
  } finally {
    card.remove();
  }
});

test("settings-card guards export races, surfaces non-ok import errors, diffs subscribed hass, and delays blob revoke", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;
  const revokedUrls: string[] = [];
  URL.createObjectURL = () => "blob:settings-export";
  URL.revokeObjectURL = (url: string) => {
    revokedUrls.push(url);
  };

  const catalog = makeCatalogPayload();
  const entryA = catalog.growboxes[0];
  const entryB = catalog.growboxes[1];
  const entryAId = entryA.entry_id;
  const entryBId = entryB.entry_id;

  let resolveExportA: ((v: unknown) => void) | null = null;
  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card" });
  document.body.appendChild(card);

  try {
    card.hass = {
      language: "en",
      user: { is_admin: true },
      states: { "sensor.unrelated": { state: "1" } },
      connection: {
        subscribeMessage: async (cb) => {
          (cb as (p: SettingsCatalogPayload) => void)(catalog);
          return () => {};
        },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/export_settings") {
          if (msg.entry_id === entryAId) {
            return (await new Promise<unknown>((res) => {
              resolveExportA = res;
            })) as T;
          }
          return {
            schema_version: 1,
            exported_at: "2026-06-15T12:00:00+00:00",
            growbox_name: entryB.name,
            diff_count: 1,
            options: { fusion_strategy: "median" },
            excluded_entity_keys: [],
          } as T;
        }
        if (msg.type === "kraut_control/import_settings") {
          if (msg.dry_run) {
            return {
              ok: true,
              dry_run: true,
              entry_id: entryBId,
              applied_count: 1,
              skipped_keys: [],
              invalid_keys: {},
              changes: [
                {
                  key: "fusion_strategy",
                  old: "average",
                  new: "median",
                  requires_reload: false,
                  mid_run_risky: false,
                },
              ],
              requires_reload: false,
              has_mid_run_risky: false,
            } as T;
          }
          // Non-ok apply response with empty invalid_keys must show explicit error alert
          return {
            ok: false,
            dry_run: false,
            entry_id: entryBId,
            applied_count: 0,
            skipped_keys: [],
            invalid_keys: {},
            changes: [],
            requires_reload: false,
            has_mid_run_risky: false,
          } as T;
        }
        return catalog as unknown as T;
      },
    };
    await card.updateComplete;
    const root = card.shadowRoot!;

    // 1) Subscribed hass tick with unrelated entity must NOT trigger redundant re-renders
    let renderCalls = 0;
    const origUpdate = card.requestUpdate.bind(card);
    card.requestUpdate = ((...args: Parameters<typeof card.requestUpdate>) => {
      renderCalls += 1;
      return origUpdate(...args);
    }) as typeof card.requestUpdate;
    card.hass = {
      ...card.hass!,
      states: { "sensor.unrelated": { state: "2" } },
    };
    assert.equal(renderCalls, 0);
    card.requestUpdate = origUpdate;

    // 2) Cross-growbox export race: switching to Tent B & opening export before Tent A resolves ignores Tent A payload
    (root.querySelector(`[data-portability-toggle="${entryAId}"]`) as HTMLButtonElement).click();
    await card.updateComplete;
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    scopeSel.value = entryBId;
    scopeSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    (root.querySelector(`[data-portability-toggle="${entryBId}"]`) as HTMLButtonElement).click();
    await card.updateComplete;
    await Promise.resolve();
    await card.updateComplete;
    (resolveExportA as ((v: unknown) => void) | null)?.({
      schema_version: 1,
      exported_at: "2026-06-15T12:00:00+00:00",
      growbox_name: entryA.name,
      diff_count: 5,
      options: { fusion_strategy: "trimmed_mean" },
      excluded_entity_keys: [],
    });
    await Promise.resolve();
    await card.updateComplete;
    const summaryEl = root.querySelector(
      `[data-portability-drawer="${entryBId}"] [data-export-summary]`,
    );
    assert.ok(summaryEl?.textContent?.includes("1"));
    assert.ok(!summaryEl?.textContent?.includes("5"));

    // 3) Export download delays URL.revokeObjectURL by 1000ms for Safari/iOS compatibility
    (root.querySelector("[data-export-download]") as HTMLButtonElement).click();
    assert.equal(revokedUrls.length, 0);
    vi.advanceTimersByTime(1000);
    assert.deepEqual(revokedUrls, ["blob:settings-export"]);

    // 4) Non-ok apply response with empty invalid_keys surfaces explicit error (not no-changes)
    const ta = root.querySelector<HTMLTextAreaElement>("[data-import-textarea]")!;
    ta.value = JSON.stringify({ fusion_strategy: "median" });
    ta.dispatchEvent(new Event("input"));
    await card.updateComplete;
    (root.querySelector("[data-import-preview-btn]") as HTMLButtonElement).click();
    await Promise.resolve();
    await Promise.resolve();
    await card.updateComplete;
    (root.querySelector("[data-import-apply-btn]") as HTMLButtonElement).click();
    await Promise.resolve();
    await Promise.resolve();
    await card.updateComplete;
    assert.ok(root.querySelector("[data-import-failed]"));
  } finally {
    card.remove();
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
    vi.useRealTimers();
  }
});

test("settings-card confirm bar focuses Cancel, cancels on Escape, reconciles on WS push, and shows pending bool candidate state", async () => {
  const baseCatalog = makeCatalogPayload();
  // Mark a bool option row as mid_run_risky so toggling opens the confirm bar
  const riskyBoolRow = {
    id: "e_tent_a:co2_enrichment_enabled",
    key: "co2_enrichment_enabled",
    group: "climate",
    label: "CO2 Enrichment",
    description: "Enable CO2 dosing during light hours.",
    keywords: "co2",
    source: "options" as const,
    source_label: "Options",
    menu_path: "Climate -> CO2",
    value_display: "Off",
    default_display: "Off",
    is_modified: false,
    is_expert: false,
    requires_reload: false,
    deep_link: "/config/integrations/integration/kraut_control",
    entry_id: "e_tent_a",
    can_reset: false,
    option_control: {
      scope: "growbox" as const,
      value_type: "bool" as const,
      raw_value: false,
      default_value: false,
      mid_run_risky: true,
    },
  };
  const catalogWithBool: SettingsCatalogPayload = {
    ...baseCatalog,
    growboxes: baseCatalog.growboxes.map((box, idx) =>
      idx === 0
        ? {
            ...box,
            groups: box.groups.map((grp, gIdx) =>
              gIdx === 0 ? { ...grp, rows: [...grp.rows, riskyBoolRow] } : grp,
            ),
          }
        : box,
    ),
  };

  const pushCbs: Array<(payload: SettingsCatalogPayload) => void> = [];
  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card" });
  document.body.appendChild(card);

  try {
    card.hass = {
      language: "en",
      user: { is_admin: true },
      connection: {
        subscribeMessage: async (cb) => {
          const typedCb = cb as (payload: SettingsCatalogPayload) => void;
          pushCbs.push(typedCb);
          typedCb(catalogWithBool);
          return () => {};
        },
      },
      callWS: async <T>() => catalogWithBool as unknown as T,
    };
    await settle(card);
    const root = card.shadowRoot!;

    // Switch to Exhaust category where riskyBoolRow was attached
    (root.querySelector('[data-nav-tab="group:exhaust"]') as HTMLButtonElement).click();
    await settle(card);

    // 1. Toggling risky bool switch shows candidate ON state and focuses Cancel button
    const boolSwitch = root.querySelector<HTMLButtonElement>(
      '[data-option-switch="co2_enrichment_enabled"]',
    )!;
    assert.equal(boolSwitch.getAttribute("aria-checked"), "false");
    boolSwitch.click();
    await settle(card);

    assert.ok(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]'));
    assert.equal(boolSwitch.getAttribute("aria-checked"), "true");
    assert.equal(boolSwitch.classList.contains("is-on"), true);
    const cancelBtn = root.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!;
    assert.equal(root.activeElement === cancelBtn, true);

    // 2. Pressing Escape closes confirm bar, snaps switch back to OFF, and restores focus to switch
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]'), null);
    assert.equal(boolSwitch.getAttribute("aria-checked"), "false");
    assert.equal(root.activeElement === boolSwitch, true);

    // 3. Reopening and toggling switch back to persisted value cancels cleanly
    boolSwitch.click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]'));
    boolSwitch.click();
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]'), null);

    // 4. External WS push changing the underlying option value reconciles & closes stale confirm bar
    boolSwitch.click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]'));
    const pushedChanged: SettingsCatalogPayload = {
      ...catalogWithBool,
      growboxes: catalogWithBool.growboxes.map((box, idx) =>
        idx === 0
          ? {
              ...box,
              groups: box.groups.map((grp, gIdx) =>
                gIdx === 0
                  ? {
                      ...grp,
                      rows: grp.rows.map((r) =>
                        r.id === riskyBoolRow.id
                          ? {
                              ...r,
                              value_display: "On",
                              option_control: { ...r.option_control!, raw_value: true },
                            }
                          : r,
                      ),
                    }
                  : grp,
              ),
            }
          : box,
      ),
    };
    pushCbs[0]?.(pushedChanged);
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]'), null);
  } finally {
    card.remove();
  }
});

test("settings helpers cover edge branches for display formatting, clamping, export filenames, and JSON import", () => {
  assert.equal(
    formatOptionCandidateDisplay(
      {
        scope: "growbox",
        value_type: "select",
        raw_value: "a",
        default_value: "a",
        options: [{ value: "a", label: "Alpha" }],
        mid_run_risky: false,
      },
      "unknown_opt",
      "On",
      "Off",
    ),
    "unknown_opt",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        scope: "growbox",
        value_type: "number",
        raw_value: 20,
        default_value: 20,
        unit: "°C",
        mid_run_risky: false,
      },
      22.5,
      "On",
      "Off",
    ),
    "22.5 °C",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        scope: "growbox",
        value_type: "number",
        raw_value: 50,
        default_value: 50,
        unit: "%",
        mid_run_risky: false,
      },
      75,
      "On",
      "Off",
    ),
    "75%",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        scope: "growbox",
        value_type: "number",
        raw_value: 5,
        default_value: 5,
        mid_run_risky: false,
      },
      8,
      "On",
      "Off",
    ),
    "8",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        scope: "growbox",
        value_type: "bool",
        raw_value: true,
        default_value: false,
        mid_run_risky: false,
      },
      false,
      "On",
      "Off",
    ),
    "Off",
  );
  assert.equal(clampAndRoundNumber(12.345, undefined, undefined, 0.1), 12.3);
  assert.equal(clampAndRoundNumber(12.345, undefined, undefined, 0), 12);
  assert.equal(buildExportFilename("!!!"), "kraut-control-settings-growbox.json");
  assert.equal(parseImportJson("   ", "en").ok, false);
  assert.equal(parseImportJson("[1,2]", "en").ok, false);
  assert.equal(parseImportJson("{bad json", "en").ok, false);
  assert.equal(
    readLiveSelectValue(
      undefined,
      { entity_id: "select.x", domain: "select", options: [], disabled_in_registry: false },
      "Fallback",
    ),
    "",
  );
  assert.equal(
    readLiveNumberValue(
      undefined,
      { entity_id: "number.x", domain: "number", disabled_in_registry: false },
      "not-a-number",
    ),
    null,
  );
  assert.equal(
    readLiveSwitchState(
      undefined,
      { entity_id: "switch.x", domain: "switch", disabled_in_registry: false },
      "Off",
    ),
    false,
  );
  assert.equal(
    isAdminAccessBlocked({ user: { is_admin: true }, callWS: async () => ({}) as never }, null),
    false,
  );
  // 4-decimal backend parity for lux_to_ppfd_factor (step 0.001, default 0.0185)
  assert.equal(clampAndRoundNumber(0.0185, 0.005, 0.05, 0.001), 0.0185);
  assert.equal(clampAndRoundNumber(0.0185 + 0.001, 0.005, 0.05, 0.001), 0.0195);
  // German decimal comma and DIN 5008 percent spacing in candidate previews
  assert.equal(
    formatOptionCandidateDisplay(
      {
        scope: "growbox",
        value_type: "number",
        raw_value: 10,
        default_value: 10,
        step: 1,
        unit: "%",
        mid_run_risky: true,
      },
      15,
      "An",
      "Aus",
      "de",
    ),
    "15\u00a0%",
  );
  assert.equal(
    formatOptionCandidateDisplay(
      {
        scope: "growbox",
        value_type: "number",
        raw_value: 0.0185,
        default_value: 0.0185,
        step: 0.001,
        mid_run_risky: false,
      },
      0.0195,
      "An",
      "Aus",
      "de",
    ),
    "0,0195",
  );
  // Localized validation error codes + unknown code fallback
  const identityT = (key: string) => key;
  assert.equal(
    formatImportValidationCode("min_exceeds_max", identityT),
    "import_err_min_exceeds_max",
  );
  assert.equal(
    formatImportValidationCode("camera_required_for_snapshots", identityT),
    "import_err_camera_required",
  );
  assert.equal(
    formatImportValidationCode("ppfd_sensor_required", identityT),
    "import_err_ppfd_required",
  );
  assert.equal(formatImportValidationCode("future_custom_code", identityT), "future_custom_code");
  // Thousands-grouped German numeric display fallback
  assert.equal(
    readLiveNumberValue(
      undefined,
      { entity_id: "number.x", domain: "number", disabled_in_registry: false },
      "1.200,5 µmol/m²/s",
    ),
    1200.5,
  );
});

test("settings-card prevents empty-input zero clobbering, steps repeatedly while confirm bar is open, and guards display-only setConfig + async races", async () => {
  const serviceCalls: Array<{ domain: string; service: string; data: Record<string, unknown> }> =
    [];
  const wsCalls: Array<Record<string, unknown>> = [];
  const slowHolder: { resolve: (() => void) | null } = { resolve: null };
  let pushCatalog: ((p: SettingsCatalogPayload) => void) | null = null;

  const catalog: SettingsCatalogPayload = makeCatalogPayload({
    global_group: {
      key: "global",
      title: "All Growboxes (Global)",
      icon: "mdi:earth",
      configured: true,
      modified_count: 1,
      deep_link: "/config/integrations/integration/kraut_control",
      rows: [
        {
          id: "global:register_sidebar_dashboard",
          key: "register_sidebar_dashboard",
          group: "global",
          label: "Sidebar dashboard",
          description: "Automatically register KrautControl in the sidebar.",
          source: "options",
          source_label: "Options",
          menu_path: "Integration → Configure",
          deep_link: "/config/integrations/integration/kraut_control",
          value_display: "Mixed (1/2 growboxes)",
          default_display: "On",
          is_modified: true,
          is_expert: false,
          requires_reload: false,
          keywords: "sidebar dashboard",
          entry_id: "global",
          can_reset: true,
          option_control: {
            value_type: "bool",
            raw_value: true,
            default_value: true,
            mid_run_risky: false,
            scope: "global",
          },
        },
      ],
    },
    growboxes: [
      {
        entry_id: "entry_step",
        name: "Stepper Tent",
        phase: "early_flower",
        phase_label: "Early Flower",
        operating_mode: "autopilot",
        operating_mode_label: "Autopilot",
        modified_count: 1,
        groups: [
          {
            key: "light_photoperiod",
            title: "Light & Photoperiod",
            icon: "mdi:white-balance-sunny",
            configured: true,
            modified_count: 1,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "entry_step:max_light_intensity",
                key: "max_light_intensity",
                group: "light_photoperiod",
                label: "Max light intensity",
                description: "Upper brightness cap.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "80%",
                default_display: "100%",
                unit: "%",
                is_modified: true,
                is_expert: false,
                requires_reload: false,
                keywords: "light",
                entry_id: "entry_step",
                can_reset: true,
                entity_control: {
                  entity_id: "number.step_max_light",
                  domain: "number",
                  min: 10,
                  max: 100,
                  step: 5,
                  unit: "%",
                  disabled_in_registry: false,
                  default_value: 100,
                },
              },
              {
                id: "entry_step:heat_limited_light_max_cut_pct",
                key: "heat_limited_light_max_cut_pct",
                group: "light_photoperiod",
                label: "Heat-limited light cut",
                description: "P3 heat dimming budget.",
                source: "options",
                source_label: "Options",
                menu_path: "Options",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "0%",
                default_display: "0%",
                unit: "%",
                is_modified: false,
                is_expert: true,
                requires_reload: false,
                keywords: "heat cut",
                entry_id: "entry_step",
                can_reset: false,
                option_control: {
                  value_type: "number",
                  raw_value: 0,
                  default_value: 0,
                  min: 0,
                  max: 20,
                  step: 1,
                  unit: "%",
                  mid_run_risky: true,
                  scope: "growbox",
                },
              },
              {
                id: "entry_step:quiet_hours_start",
                key: "quiet_hours_start",
                group: "light_photoperiod",
                label: "Quiet-hours start",
                description: "Start time.",
                source: "options",
                source_label: "Options",
                menu_path: "Options",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "22:00",
                default_display: "22:00",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "quiet start",
                entry_id: "entry_step",
                can_reset: false,
                option_control: {
                  value_type: "time",
                  raw_value: "22:00",
                  default_value: "22:00",
                  mid_run_risky: false,
                  scope: "growbox",
                },
              },
            ],
          },
        ],
      },
    ],
  });

  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
  // Cold-start getCardSize() matches meta.ts cardSize (6)
  assert.equal(card.getCardSize(), 6);
  document.body.appendChild(card);

  try {
    const hass: HomeAssistant = {
      language: "en",
      user: { is_admin: true },
      states: {
        "number.step_max_light": { state: "80" },
      },
      connection: {
        subscribeMessage: async <T>(cb: (p: T) => void, msg: Record<string, unknown>) => {
          wsCalls.push(msg);
          pushCatalog = cb as unknown as (p: SettingsCatalogPayload) => void;
          cb(catalog as unknown as T);
          return () => {};
        },
      },
      callService: async (domain, service, data) => {
        serviceCalls.push({ domain, service, data: data ?? {} });
        if (slowHolder.resolve === null && data?.value === 75) {
          await new Promise<void>((res) => {
            slowHolder.resolve = res;
          });
        }
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/export_settings") {
          return {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: "Stepper Tent",
            entry_id: "entry_step",
            diff_count: 1,
            diff: {},
            all_settings: {},
          } as unknown as T;
        }
        return catalog as unknown as T;
      },
    };
    card.hass = hass;
    await settle(card);
    const root = card.shadowRoot!;

    // 1. Global scope shows mixed global bool value alongside switch, and scope selector reflects modified count.
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    const globalOpt = scopeSel.querySelector<HTMLOptionElement>('option[value="global"]')!;
    assert.ok(globalOpt.textContent?.includes("(1)"));
    scopeSel.value = "global";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);
    assert.equal(
      root.querySelector("[data-mixed-value]")?.textContent?.trim(),
      "Mixed (1/2 growboxes)",
    );

    // Switch back to Stepper Tent and enable Expert toggle so heat_limited_light_max_cut_pct is visible.
    scopeSel.value = "entry_step";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);
    (root.querySelector("[data-expert-toggle]") as HTMLButtonElement).click();
    await settle(card);

    // 2. Scoped aria-labels on info & reset buttons include the setting label & default value.
    const moreInfoBtn = root.querySelector('[data-more-info="number.step_max_light"]')!;
    assert.ok(moreInfoBtn.getAttribute("aria-label")?.includes("Max light intensity"));
    const resetBtn = root.querySelector('[data-reset-row="max_light_intensity"]')!;
    assert.ok(resetBtn.getAttribute("aria-label")?.includes("100%"));

    // 3. Empty <input type="number"> and no-op edits snap back without firing service/WS calls.
    const liveInput = root.querySelector<HTMLInputElement>(
      '[data-inline-number="number.step_max_light"]',
    )!;
    liveInput.value = "";
    liveInput.dispatchEvent(new Event("change"));
    await settle(card);
    assert.equal(serviceCalls.length, 0);
    assert.equal(liveInput.value, "80");

    liveInput.value = "80";
    liveInput.dispatchEvent(new Event("change"));
    await settle(card);
    assert.equal(serviceCalls.length, 0);

    const optInput = root.querySelector<HTMLInputElement>(
      '[data-option-number="heat_limited_light_max_cut_pct"]',
    )!;
    optInput.value = "";
    optInput.dispatchEvent(new Event("change"));
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]'), null);
    assert.equal(optInput.value, "0");

    const timeInput = root.querySelector<HTMLInputElement>(
      '[data-option-time="quiet_hours_start"]',
    )!;
    timeInput.value = "";
    timeInput.dispatchEvent(new Event("change"));
    await settle(card);
    assert.equal(timeInput.value, "22:00");
    assert.equal(wsCalls.filter((c) => c.type === "kraut_control/update_setting").length, 0);

    // 4. Repeated +/- stepping on confirm-required option advances displayNum (0 -> 1 -> 2)
    // and enables "-" back to 0 (canceling the confirm bar cleanly).
    const incBtn = root.querySelector<HTMLButtonElement>(
      '[data-option-inc="heat_limited_light_max_cut_pct"]',
    )!;
    const decBtn = root.querySelector<HTMLButtonElement>(
      '[data-option-dec="heat_limited_light_max_cut_pct"]',
    )!;
    assert.equal(decBtn.disabled, true);
    incBtn.click();
    await settle(card);
    assert.equal(optInput.value, "1");
    assert.equal(decBtn.disabled, false);
    assert.ok(
      root
        .querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]')
        ?.textContent?.includes("1%"),
    );

    incBtn.click();
    await settle(card);
    assert.equal(optInput.value, "2");
    assert.ok(
      root
        .querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]')
        ?.textContent?.includes("2%"),
    );

    decBtn.click();
    await settle(card);
    assert.equal(optInput.value, "1");
    decBtn.click();
    await settle(card);
    assert.equal(optInput.value, "0");
    assert.equal(root.querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]'), null);

    // 5. Vertical category rail keyboard ArrowDown / Home / End navigation.
    const tablist = root.querySelector<HTMLElement>('[role="tablist"]')!;
    assert.equal(tablist.getAttribute("aria-orientation"), "vertical");
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await settle(card);
    assert.equal(
      root.querySelector('[data-nav-tab="changed"]')?.getAttribute("aria-selected"),
      "true",
    );
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await settle(card);
    assert.equal(
      root.querySelector('[data-nav-tab="group:light_photoperiod"]')?.getAttribute("aria-selected"),
      "true",
    );
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await settle(card);
    assert.equal(
      root.querySelector('[data-nav-tab="group:light_photoperiod"]')?.getAttribute("aria-selected"),
      "true",
    );

    // 6. Display-only setConfig(show_header) must NOT trigger WS resubscribe/refetch.
    const wsCountBefore = wsCalls.length;
    card.setConfig({
      type: "custom:kraut-control-settings-card",
      scope: "all",
      language: "en",
      show_header: false,
    });
    await settle(card);
    assert.equal(wsCalls.length, wsCountBefore);
    assert.equal(root.querySelector(".kc-card-header"), null);

    // 7. Oversized import file is rejected with import_file_too_large error.
    (root.querySelector('[data-portability-toggle="entry_step"]') as HTMLButtonElement).click();
    await settle(card);
    const fileInput = root.querySelector<HTMLInputElement>("[data-import-file]")!;
    Object.defineProperty(fileInput, "files", {
      configurable: true,
      value: [{ size: MAX_IMPORT_FILE_BYTES + 1, text: async () => "{}" }],
    });
    fileInput.dispatchEvent(new Event("change"));
    await settle(card);
    assert.ok(root.querySelector("[data-import-error]")?.textContent?.includes("256 KB"));
    assert.equal(
      root.querySelector("[data-import-textarea]")?.getAttribute("aria-invalid"),
      "true",
    );

    // 8. Export data auto-refreshes silently when a catalog push arrives with drawer open.
    const exportCountBefore = wsCalls.filter(
      (c) => c.type === "kraut_control/export_settings",
    ).length;
    pushCatalog!(catalog);
    await settle(card);
    assert.equal(
      wsCalls.filter((c) => c.type === "kraut_control/export_settings").length,
      exportCountBefore + 1,
    );

    // 9. Target change while a service call is in flight suppresses late error/toast.
    (root.querySelector('[data-step-dec="number.step_max_light"]') as HTMLButtonElement).click();
    await settle(card);
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "global", language: "en" });
    slowHolder.resolve?.();
    await settle(card);
    assert.equal(root.querySelector(".kc-alert.is-error"), null);

    // 10. Non-admin hass drops getCardSize() to 2 and clears portability/confirm state.
    card.hass = { ...hass, user: { is_admin: false } };
    await settle(card);
    assert.equal(card.getCardSize(), 2);
    assert.ok(root.querySelector("[data-admin-blocked]"));

    // 11. Config form localizes scope options for German & English.
    const origLang = document.documentElement.lang;
    try {
      document.documentElement.lang = "de";
      const deForm = KrautControlSettingsCard.getConfigForm() as {
        schema: Array<{
          name: string;
          selector: { select?: { options: Array<{ value: string; label: string }> } };
        }>;
      };
      const deScopeOpts = deForm.schema[0].selector.select!.options;
      assert.equal(deScopeOpts[0].label, "Alle (Global + Growboxen)");
      assert.equal(deScopeOpts.find((o) => o.value === "quiet_hours")?.label, "Nachtruhe");

      document.documentElement.lang = "en";
      const enForm = KrautControlSettingsCard.getConfigForm() as {
        schema: Array<{
          name: string;
          selector: { select?: { options: Array<{ value: string; label: string }> } };
        }>;
      };
      assert.equal(enForm.schema[0].selector.select!.options[0].label, "All (Global + Growboxes)");
    } finally {
      document.documentElement.lang = origLang;
    }
  } finally {
    card.remove();
  }
});

test("settings-card renders paired Min/Max & Start/End range controls, collapsed inactive blocks, shared Lung Room deduplication, and standalone topic scopes", async () => {
  const sharedLrGroup = {
    key: "lung_room",
    title: "Lung Room",
    icon: "mdi:home-thermometer-outline",
    configured: true,
    modified_count: 1,
    room_key: "grow_room",
    shared_tents: ["Tent 1", "Tent 2"],
    deep_link: "/config/integrations/integration/kraut_control",
    rows: [
      {
        id: "t1:lung_room_identity",
        key: "lung_room_identity",
        group: "lung_room",
        label: "Room",
        description: "Shared room name.",
        source: "subentry" as const,
        source_label: "Sub-entry",
        menu_path: "Integration → Lung Room",
        deep_link: "/config/integrations/integration/kraut_control",
        value_display: "Grow Room",
        is_modified: false,
        is_expert: false,
        requires_reload: false,
        keywords: "lung room grow room",
        sub_block_id: "lr1",
        sub_block_label: "Grow Room",
      },
      {
        id: "t1:lung_room_min_temp",
        key: "lung_room_min_temp",
        group: "lung_room",
        label: "Room min comfort temp",
        description: "Min room temp.",
        source: "live_control" as const,
        source_label: "Live control",
        menu_path: "Lung Room Config Entity",
        deep_link: "/config/integrations/integration/kraut_control",
        value_display: "16.0 °C",
        default_display: "16.0 °C",
        unit: "°C",
        is_modified: false,
        is_expert: false,
        requires_reload: false,
        keywords: "room min temp",
        sub_block_id: "lr1",
        sub_block_label: "Grow Room",
        entity_control: {
          entity_id: "number.lr_min_temp",
          domain: "number" as const,
          min: 10,
          max: 24,
          step: 0.5,
          unit: "°C",
          disabled_in_registry: false,
          default_value: 16,
        },
      },
      {
        id: "t1:lung_room_max_temp",
        key: "lung_room_max_temp",
        group: "lung_room",
        label: "Room max comfort temp",
        description: "Max room temp.",
        source: "live_control" as const,
        source_label: "Live control",
        menu_path: "Lung Room Config Entity",
        deep_link: "/config/integrations/integration/kraut_control",
        value_display: "25.0 °C",
        default_display: "26.0 °C",
        unit: "°C",
        is_modified: true,
        is_expert: false,
        requires_reload: false,
        is_active_limit: true,
        effective_hint: "Currently capping room ventilation.",
        effective_tone: "warn" as const,
        keywords: "room max temp",
        sub_block_id: "lr1",
        sub_block_label: "Grow Room",
        can_reset: true,
        entity_control: {
          entity_id: "number.lr_max_temp",
          domain: "number" as const,
          min: 18,
          max: 32,
          step: 0.5,
          unit: "°C",
          disabled_in_registry: false,
          default_value: 26,
        },
      },
    ],
  };

  const payload: SettingsCatalogPayload = {
    found: true,
    language: "de",
    scope: "all",
    integration_url: "/config/integrations/integration/kraut_control",
    global_group: {
      key: "global",
      title: "Alle Growboxen (Global)",
      icon: "mdi:earth",
      configured: true,
      modified_count: 0,
      deep_link: "/config/integrations/integration/kraut_control",
      rows: [
        {
          id: "global:ui_language",
          key: "ui_language",
          group: "global",
          label: "Sprache",
          description: "HA-Profilsprache.",
          source: "options",
          source_label: "Optionen",
          menu_path: "HA-Profil",
          deep_link: "/config/integrations/integration/kraut_control",
          value_display: "Deutsch",
          is_modified: false,
          is_expert: false,
          requires_reload: false,
          keywords: "sprache",
        },
      ],
    },
    growboxes: [
      {
        entry_id: "t1",
        name: "Tent 1",
        phase: "late_flower",
        phase_label: "Späte Blüte",
        operating_mode: "autopilot",
        operating_mode_label: "Autopilot",
        modified_count: 0,
        groups: [
          {
            key: "exhaust",
            title: "Abluft & AKF",
            icon: "mdi:fan",
            configured: true,
            modified_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "t1:min_exhaust_speed",
                key: "min_exhaust_speed",
                group: "exhaust",
                label: "Minimale Abluft",
                description: "Untergrenze.",
                source: "live_control",
                source_label: "Live-Regler",
                menu_path: "Live Config Entity",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "25\u00a0%",
                default_display: "25\u00a0%",
                unit: "%",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "min abluft",
                entity_control: {
                  entity_id: "number.t1_min_exh",
                  domain: "number",
                  min: 0,
                  max: 100,
                  step: 5,
                  unit: "%",
                  disabled_in_registry: false,
                },
              },
              {
                id: "t1:max_exhaust_speed",
                key: "max_exhaust_speed",
                group: "exhaust",
                label: "Maximale Abluft",
                description: "Obergrenze.",
                source: "live_control",
                source_label: "Live-Regler",
                menu_path: "Live Config Entity",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "100\u00a0%",
                default_display: "100\u00a0%",
                unit: "%",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "max abluft",
                entity_control: {
                  entity_id: "number.t1_max_exh",
                  domain: "number",
                  min: 20,
                  max: 100,
                  step: 5,
                  unit: "%",
                  disabled_in_registry: false,
                },
              },
            ],
          },
          {
            key: "climate_vpd",
            title: "Klima & Blatt-VPD",
            icon: "mdi:thermometer-water",
            configured: true,
            modified_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "t1:day_temp_offset",
                key: "day_temp_offset",
                group: "climate_vpd",
                label: "Tag-Temperatur-Offset",
                description: "Tag-Offset.",
                source: "live_control",
                source_label: "Live-Regler",
                menu_path: "Live Config Entity",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "0,0 °C",
                default_display: "0,0 °C",
                unit: "°C",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "tag offset",
                entity_control: {
                  entity_id: "number.t1_day_off",
                  domain: "number",
                  min: -5,
                  max: 5,
                  step: 0.5,
                  unit: "°C",
                  disabled_in_registry: false,
                },
              },
              {
                id: "t1:manual_target_temp",
                key: "manual_target_temp",
                group: "climate_vpd",
                label: "Manuelle Zieltemperatur",
                description: "Manuelle Temp.",
                source: "live_control",
                source_label: "Live-Regler",
                menu_path: "Live Config Entity",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "24,0 °C",
                default_display: "24,0 °C",
                unit: "°C",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                inactive_group: "manual_targets",
                effective_hint: "Nur im Modus Manuell aktiv.",
                effective_tone: "info",
                keywords: "manuell temperatur",
                entity_control: {
                  entity_id: "number.t1_man_temp",
                  domain: "number",
                  min: 12,
                  max: 32,
                  step: 0.5,
                  unit: "°C",
                  disabled_in_registry: false,
                },
              },
              {
                id: "t1:day_leaf_temp_offset",
                key: "day_leaf_temp_offset",
                group: "climate_vpd",
                label: "Blatt-Offset Tag",
                description: "Blatt-Offset.",
                source: "live_control",
                source_label: "Live-Regler",
                menu_path: "Live Config Entity",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "-1,5 °C",
                default_display: "-1,5 °C",
                unit: "°C",
                is_modified: true,
                is_expert: true,
                requires_reload: false,
                inactive_group: "leaf_temp_offsets",
                effective_hint: "Durch IR-Sensor übersteuert.",
                effective_tone: "info",
                keywords: "blatt ir offset",
                entity_control: {
                  entity_id: "number.t1_leaf_off",
                  domain: "number",
                  min: -5,
                  max: 2,
                  step: 0.1,
                  unit: "°C",
                  disabled_in_registry: false,
                },
              },
            ],
          },
          {
            key: "quiet_hours",
            title: "Nachtruhe",
            icon: "mdi:weather-night",
            configured: true,
            modified_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "t1:quiet_hours_start",
                key: "quiet_hours_start",
                group: "quiet_hours",
                label: "Nachtruhe Start",
                description: "Startzeit.",
                source: "options",
                source_label: "Optionen",
                menu_path: "Optionen",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "22:00",
                default_display: "22:00",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "nachtruhe start",
                entry_id: "t1",
                option_control: {
                  value_type: "time",
                  raw_value: "22:00",
                  default_value: "22:00",
                  mid_run_risky: false,
                  scope: "growbox",
                },
              },
              {
                id: "t1:quiet_hours_end",
                key: "quiet_hours_end",
                group: "quiet_hours",
                label: "Nachtruhe Ende",
                description: "Endzeit.",
                source: "options",
                source_label: "Optionen",
                menu_path: "Optionen",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "07:00",
                default_display: "07:00",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "nachtruhe ende",
                entry_id: "t1",
                option_control: {
                  value_type: "time",
                  raw_value: "07:00",
                  default_value: "07:00",
                  mid_run_risky: false,
                  scope: "growbox",
                },
              },
            ],
          },
          sharedLrGroup,
        ],
      },
      {
        entry_id: "t2",
        name: "Tent 2",
        phase: "drying",
        phase_label: "Trocknung",
        operating_mode: "autopilot",
        operating_mode_label: "Autopilot",
        modified_count: 0,
        groups: [sharedLrGroup],
      },
    ],
  };

  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "de" });
  document.body.appendChild(card);

  try {
    card.hass = {
      language: "de",
      user: { id: "admin", is_admin: true },
      states: {
        "number.t1_min_exh": { state: "25" },
        "number.t1_max_exh": { state: "100" },
        "number.lr_min_temp": { state: "16" },
        "number.lr_max_temp": { state: "25" },
      },
      callWS: async <T>() => payload as unknown as T,
    };
    await settle(card);
    const root = card.shadowRoot!;

    // 1. Exhaust renders paired Min/Max range row (`data-pair-id="exhaust_speed"`) with inline descriptions.
    assert.ok(root.querySelector('[data-pair-id="exhaust_speed"]'));
    assert.ok(root.querySelector('[data-row-key="min_exhaust_speed"]'));
    assert.ok(root.querySelector('[data-row-key="max_exhaust_speed"]'));
    assert.equal(
      root.querySelector('[data-row-key="min_exhaust_speed"] [data-row-desc]')?.textContent?.trim(),
      "Untergrenze.",
    );

    // 2. Climate & VPD collapses inactive manual targets & leaf-temp offsets into closed <details> blocks.
    const mobileSel = root.querySelector<HTMLSelectElement>("[data-mobile-category-select]")!;
    mobileSel.value = "group:climate_vpd";
    mobileSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(
      root.querySelector('[data-row-key="day_temp_offset"] [data-row-desc]')?.textContent?.trim(),
      "Tag-Offset.",
    );
    const tipText = root
      .querySelector('[data-row-key="day_temp_offset"] kc-tooltip')
      ?.getAttribute("text");
    assert.ok(tipText?.includes("number.t1_day_off"));
    assert.equal(tipText?.includes("Tag-Offset."), false);
    const manualDetails = root.querySelector<HTMLDetailsElement>(
      '[data-inactive-group="manual_targets"]',
    )!;
    const leafDetails = root.querySelector<HTMLDetailsElement>(
      '[data-inactive-group="leaf_temp_offsets"]',
    )!;
    assert.equal(manualDetails.open, false);
    assert.equal(leafDetails.open, false);

    // 3. Quiet Hours pairs start & end into a compact time-window range row.
    (root.querySelector('[data-nav-tab="group:quiet_hours"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-pair-id="quiet_hours_window"]'));

    // 4. Shared Lung Room is elevated to top-level scope, jumpable from Tent 1 rail, and deduplicated in search.
    const jumpLr = root.querySelector<HTMLButtonElement>(
      '[data-jump-scope="lung_room:grow_room"]',
    )!;
    assert.ok(jumpLr);
    jumpLr.click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-tier-section="lung_room:grow_room"]'));
    assert.ok(
      root.querySelector("[data-shared-tents-badge]")?.textContent?.includes("Tent 1, Tent 2"),
    );
    assert.ok(root.querySelector('[data-pair-id="lung_room_temp"]'));
    assert.ok(root.querySelector("[data-active-limits-banner]"));

    // Global search for "room max temp" returns exactly ONE deduplicated Lung Room match (not 2!).
    const search = root.querySelector<HTMLInputElement>("[data-settings-search]")!;
    search.value = "room max temp";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll('[data-row-key="lung_room_max_temp"]').length, 1);

    // Searching an inactive manual setting auto-opens its collapsed <details> block.
    search.value = "manuell temperatur";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(
      root.querySelector<HTMLDetailsElement>('[data-inactive-group="manual_targets"]')?.open,
      true,
    );
    search.value = "";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;

    // 5. Standalone single topic-group scope renders cleanly without Master-Detail rail.
    const singleGroupPayload: SettingsCatalogPayload = {
      ...payload,
      scope: "exhaust",
      global_group: null,
      growboxes: [{ ...payload.growboxes[0], groups: [payload.growboxes[0].groups[0]] }],
    };
    card.setConfig({
      type: "custom:kraut-control-settings-card",
      scope: "exhaust",
      growbox: "Tent 1",
      language: "de",
    });
    card.hass = {
      ...card.hass!,
      callWS: async <T>() => singleGroupPayload as unknown as T,
    };
    await settle(card);
    assert.equal(root.querySelector(".sh-rail"), null);
    assert.ok(root.querySelector('[data-pair-id="exhaust_speed"]'));
  } finally {
    card.remove();
  }
});

test("settings helpers cover rail bucketing, pairing edge cases, active limits, shared lung rooms, and filter modes", () => {
  const basePayload = makeCatalogPayload();
  const baseRows = basePayload.growboxes[0].groups.flatMap((g) => g.rows);

  // 1. filterGroupRows supports modified, live, expert, and blank-query branches
  const mixedGroup = {
    ...basePayload.growboxes[0].groups[0],
    rows: baseRows,
  };
  assert.equal(filterGroupRows(mixedGroup, "modified", "").length, 2);
  assert.equal(filterGroupRows(mixedGroup, "live", "").length, 4);
  assert.equal(filterGroupRows(mixedGroup, "expert", "").length, 1);

  // 2. extractSharedLungRooms falls back cleanly when identity row is absent & handles duplicate rooms
  const fallbackLrGroup = {
    key: "lung_room",
    title: "Lung Room",
    icon: "mdi:home-thermometer-outline",
    configured: true,
    modified_count: 0,
    room_key: "basement",
    shared_tents: ["Tent A", "Tent B"],
    deep_link: "/config/integrations/integration/kraut_control",
    rows: [
      {
        id: "a:lr_max_rh",
        key: "lung_room_max_rh",
        group: "lung_room",
        label: "Room mold ceiling",
        description: "Max RH.",
        source: "live_control" as const,
        source_label: "Live control",
        menu_path: "Lung Room",
        deep_link: "/config/integrations/integration/kraut_control",
        value_display: "62%",
        is_modified: false,
        is_expert: false,
        requires_reload: false,
        is_active_limit: true,
        keywords: "mold ceiling",
        sub_block_id: "lr_sub",
        sub_block_label: "Basement",
      },
    ],
  };
  const shared = extractSharedLungRooms([
    { ...basePayload.growboxes[0], groups: [fallbackLrGroup] },
    { ...basePayload.growboxes[1], groups: [fallbackLrGroup] },
  ]);
  assert.equal(shared.length, 1);
  assert.equal(shared[0].name, "Basement");

  const titleOnlyLrGroup = {
    ...fallbackLrGroup,
    room_key: "attic",
    rows: [{ ...fallbackLrGroup.rows[0], sub_block_label: undefined }],
  };
  const sharedTitleOnly = extractSharedLungRooms([
    { ...basePayload.growboxes[0], groups: [titleOnlyLrGroup] },
    { ...basePayload.growboxes[1], groups: [titleOnlyLrGroup] },
  ]);
  assert.equal(sharedTitleOnly[0].name, "Lung Room");

  // 3. orderGroupsIntoBuckets places unknown future groups into System bucket (both with & without existing System groups)
  const extraGrp = {
    key: "future_custom_module",
    title: "Future Module",
    icon: "mdi:star-outline",
    configured: true,
    modified_count: 0,
    deep_link: "/config/integrations/integration/kraut_control",
    rows: [],
  };
  const withSys = orderGroupsIntoBuckets([
    { ...extraGrp, key: "auxiliary_safety", title: "Aux" },
    extraGrp,
  ]);
  assert.equal(withSys.length, 1);
  assert.equal(withSys[0].groups.length, 2);

  const withoutSys = orderGroupsIntoBuckets([extraGrp]);
  assert.equal(withoutSys.length, 1);
  assert.equal(withoutSys[0].bucket.id, "system");

  // 4. resolveDefaultGrowboxCategory falls back to "changed" when all groups are shared lung rooms
  assert.equal(
    resolveDefaultGrowboxCategory(
      { ...basePayload.growboxes[0], groups: [fallbackLrGroup] },
      shared,
    ),
    "changed",
  );

  // 5. pairRenderableRows skips inactive/non-pairable rows and preserves standalone entries
  const nonPairableRows = [
    {
      ...baseRows[0],
      key: "min_exhaust_speed",
      inactive_group: "phase_offsets" as const,
      entity_control: undefined,
      option_control: undefined,
    },
    {
      ...baseRows[0],
      key: "max_exhaust_speed",
      entity_control: undefined,
      option_control: {
        value_type: "bool" as const,
        raw_value: true,
        default_value: true,
        mid_run_risky: false,
        scope: "growbox" as const,
      },
    },
  ];
  assert.equal(pairRenderableRows(nonPairableRows).length, 2);

  // 6. partitionGroupRows keeps named sub-blocks inside mixed groups (e.g. custom phase_recipe in climate_vpd)
  const partitioned = partitionGroupRows("climate_vpd", [
    {
      ...baseRows[0],
      key: "phase_recipe",
      sub_block_id: "rec1",
      sub_block_label: "Late Bloom Recipe",
    },
  ]);
  assert.equal(partitioned.subBlocks.length, 1);
  assert.equal(partitioned.subBlocks[0].label, "Late Bloom Recipe");

  // 7. collectActiveLimitRows covers null/all scope (growboxes + shared lung rooms + global) and explicit global scope
  const globalWithLimit = {
    ...basePayload.global_group!,
    rows: [{ ...basePayload.global_group!.rows[0], is_active_limit: true }],
  };
  const limitPayload: SettingsCatalogPayload = {
    ...basePayload,
    global_group: globalWithLimit,
    growboxes: [
      {
        ...basePayload.growboxes[0],
        groups: [...basePayload.growboxes[0].groups, fallbackLrGroup],
      },
      { ...basePayload.growboxes[1], groups: [fallbackLrGroup] },
    ],
  };
  const allLimits = collectActiveLimitRows(
    limitPayload,
    shared,
    null,
    "Global",
    (n) => `Lung Room: ${n}`,
  );
  assert.equal(allLimits.length, 3);
  const globalOnlyLimits = collectActiveLimitRows(
    limitPayload,
    shared,
    "global",
    "Global",
    (n) => `Lung Room: ${n}`,
  );
  assert.equal(globalOnlyLimits.length, 1);
  assert.equal(globalOnlyLimits[0].scopeId, "global");

  // 8. buildScopeOptions & searchCatalogAcrossScopes cover global matches and shared lung room counts
  const scopeOpts = buildScopeOptions(limitPayload, shared, "Global", (n) => `Lung Room: ${n}`);
  assert.ok(scopeOpts.some((o) => o.kind === "lung_room" && o.activeLimitCount === 1));
  const globalSearch = searchCatalogAcrossScopes(
    limitPayload,
    shared,
    "sidebar",
    "Global",
    (n) => `Lung Room: ${n}`,
  );
  assert.equal(globalSearch.length, 1);
  assert.equal(globalSearch[0].scopeId, "global");
});

test("SettingsPortabilityController copyExportJson uses HTTP execCommand fallback and reports failure cleanly", async () => {
  const { SettingsPortabilityController } = await import(
    "../src/cards/settings/portability_controller.ts"
  );
  const errors: Array<string | null> = [];
  const host = {
    isConnected: true,
    shadowRoot: null,
    addController: () => {},
    removeController: () => {},
    requestUpdate: () => {},
    updateComplete: Promise.resolve(true),
  };
  const ctrl = new SettingsPortabilityController(host, {
    getHass: () => null,
    getLang: () => "en",
    t: (key) => String(key),
    onError: (msg) => errors.push(msg),
    onAfterImportApplied: () => {},
  });
  ctrl.exportData = {
    schema_version: 1,
    exported_at_utc: "2026-06-15T12:00:00Z",
    growbox: "Blüte Zelt",
    entry_id: "e1",
    diff_count: 1,
    diff: { vpd_offset: 0.1 },
    all_settings: { vpd_offset: 0.1 },
  };

  const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const origExec = (document as unknown as Record<string, unknown>).execCommand;
  try {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("HTTP insecure context");
        },
      },
    });
    let execCalled = false;
    (document as unknown as Record<string, unknown>).execCommand = (cmd: string) => {
      execCalled = cmd === "copy";
      return true;
    };
    await ctrl.copyExportJson();
    assert.equal(execCalled, true);
    assert.deepEqual(errors, []);

    (document as unknown as Record<string, unknown>).execCommand = () => false;
    await ctrl.copyExportJson();
    assert.deepEqual(errors, ["copy_error"]);
  } finally {
    if (origClipboard) {
      Object.defineProperty(navigator, "clipboard", origClipboard);
    } else {
      delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
    if (origExec !== undefined) {
      (document as unknown as Record<string, unknown>).execCommand = origExec;
    } else {
      delete (document as unknown as Record<string, unknown>).execCommand;
    }
  }
});
