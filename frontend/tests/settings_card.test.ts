import assert from "node:assert/strict";
import { test } from "vitest";

import {
  clampAndRoundNumber,
  countSettingsRows,
  groupRowsBySubBlock,
  isAdminAccessBlocked,
  readLiveNumberValue,
  readLiveSelectValue,
  readLiveSwitchState,
} from "../src/cards/settings/helpers.ts";
import { KrautControlSettingsCard } from "../src/cards/settings/settings-card.ts";
import type { HomeAssistant, SettingsCatalogPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

function makeCatalogPayload(
  overrides: Partial<SettingsCatalogPayload> = {},
): SettingsCatalogPayload {
  return {
    found: true,
    language: "en",
    scope: "all",
    selected_growbox: "Tent Alpha",
    growbox_names: ["Tent Alpha", "Tent Beta"],
    integration_url: "/config/integrations/integration/kraut_control",
    global_group: {
      key: "global",
      title: "All Growboxes (Global)",
      icon: "mdi:earth",
      configured: true,
      modified_count: 1,
      live_count: 0,
      expert_count: 0,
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
        live_count: 4,
        groups: [
          {
            key: "exhaust",
            title: "Exhaust & Carbon Filter",
            icon: "mdi:fan",
            configured: true,
            modified_count: 1,
            live_count: 1,
            expert_count: 0,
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
            live_count: 2,
            expert_count: 1,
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
            live_count: 1,
            expert_count: 0,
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
            live_count: 0,
            expert_count: 0,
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
            live_count: 0,
            expert_count: 0,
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
        live_count: 0,
        groups: [
          {
            key: "auxiliary_safety",
            title: "Auxiliary Sensors, Energy & Safety",
            icon: "mdi:shield-check-outline",
            configured: true,
            modified_count: 0,
            live_count: 0,
            expert_count: 1,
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
      "80,5 %",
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

test("kraut-control-settings-card supports tier tabs, synonym search, filter chips, inline editing, more-info, deep links, and error recovery", async () => {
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

    // 2. Renders Global + 2 Growboxes + collapsed unconfigured module drawer
    const root = card.shadowRoot!;
    assert.ok(root.querySelector('[data-tier-section="global"]'));
    assert.ok(root.querySelector('[data-tier-section="entry_alpha"]'));
    assert.ok(root.querySelector('[data-tier-section="entry_beta"]'));
    assert.ok(root.querySelector('[data-unconfigured-group="curing"]'));
    assert.ok(root.querySelector('[data-subblock="z1"]'));
    assert.equal(root.querySelector("[data-match-count]")?.textContent?.trim(), "8 / 8 settings");

    // 3. Tier switching: Global only -> Tent Beta -> All
    (root.querySelector('[data-tier-tab="global"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-tier-section="global"]'));
    assert.equal(root.querySelector('[data-tier-section="entry_alpha"]'), null);

    (root.querySelector('[data-tier-tab="entry_beta"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-tier-section="global"]'), null);
    assert.ok(root.querySelector('[data-tier-section="entry_beta"]'));

    (root.querySelector('[data-tier-tab="all"]') as HTMLButtonElement).click();
    await card.updateComplete;

    // 4. Filter chips (Changed / Live / Expert) & Reset filters on no-match search
    (root.querySelector('[data-filter-chip="modified"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".sh-row").length, 3);

    (root.querySelector('[data-filter-chip="live"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".sh-row").length, 4);

    (root.querySelector('[data-filter-chip="expert"]') as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".sh-row").length, 2);

    (root.querySelector('[data-filter-chip="all"]') as HTMLButtonElement).click();
    await card.updateComplete;

    // Search by German synonym ("nachtruhe") and entity_id ("fan.alpha_exhaust")
    const search = root.querySelector<HTMLInputElement>("[data-settings-search]")!;
    search.value = "nachtruhe";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".sh-row").length, 1);
    assert.ok(root.querySelector('[data-row-key="quiet_hours_enabled"]'));

    // Unmatched search shows empty state + 1-click reset
    search.value = "zzz_unmatched_setting";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.ok(root.querySelector("[data-no-matches]"));
    (root.querySelector("[data-reset-filters]") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".sh-row").length, 8);

    // Clear search icon button
    search.value = "abluft";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".sh-row").length, 2);
    (root.querySelector("[data-search-clear]") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".sh-row").length, 8);

    // 5. Inline edits: number increment/decrement/direct input, switch toggle, select change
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

    (root.querySelector('[data-inline-switch="switch.alpha_quiet"]') as HTMLButtonElement).click();
    await settle(card);
    assert.deepEqual(serviceCalls.at(-1), {
      domain: "switch",
      service: "turn_off",
      data: { entity_id: "switch.alpha_quiet" },
    });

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

    // 6. Service failure shows dismissible error alert
    failNextService = true;
    (root.querySelector('[data-inline-switch="switch.alpha_quiet"]') as HTMLButtonElement).click();
    await settle(card);
    const alertEl = root.querySelector(".kc-alert.is-error");
    assert.ok(alertEl);
    assert.ok(alertEl.textContent?.includes("write rejected"));
    (alertEl.querySelector("button") as HTMLButtonElement).click();
    await card.updateComplete;
    assert.equal(root.querySelector(".kc-alert.is-error"), null);

    // 7. Disabled-by-default entity CTA & more-info icon button dispatch hass-more-info
    const moreInfoIds: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });
    (root.querySelector('[data-open-entity="number.alpha_ramp"]') as HTMLButtonElement).click();
    (root.querySelector('[data-more-info="switch.alpha_quiet"]') as HTMLButtonElement).click();
    assert.deepEqual(moreInfoIds, ["number.alpha_ramp", "switch.alpha_quiet"]);

    // 8. Flow-backed deep link triggers SPA location-changed without reload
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
  } finally {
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
          growbox_names: [],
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
