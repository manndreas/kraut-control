import assert from "node:assert/strict";
import { describe, expect, it, test, vi } from "vitest";

import { validateLightsOnShiftInput } from "../src/cards/settings/helpers.ts";
import { MAX_IMPORT_FILE_BYTES } from "../src/cards/settings/portability_controller.ts";
import { KrautControlSettingsCard } from "../src/cards/settings/settings-card.ts";
import {
  consumeSettingsHandoff,
  readSettingsViewState,
  requestSettingsHandoff,
  saveSettingsViewState,
} from "../src/shared/nav_handoff.ts";
import type {
  SettingsCatalogPayload,
  SettingsExportPayload,
  SettingsImportResultPayload,
  SettingsUpdateResultPayload,
} from "../src/types.ts";
import { createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";
import {
  makeSettingsCatalogPayload as makeCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
} from "./fixtures/payloads.ts";

test("kraut-control-settings-card blocks non-admin users without calling WS and handles server Unauthorized", async () => {
  let wsCalls = 0;
  const card = await mountCard(KrautControlSettingsCard, {
    config: { type: "custom:kraut-control-settings-card", language: "de" },
    hass: {
      language: "de",
      user: { id: "guest", is_admin: false },
      callWS: async <T>() => {
        wsCalls += 1;
        return {} as T;
      },
    },
  });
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
});

test("kraut-control-settings-card supports master-detail rail, scope selector, synonym search, expert toggle, inline editing, more-info, deep links, and error recovery", async () => {
  const payload = makeCatalogPayload();
  const serviceCalls: Array<{ domain: string; service: string; data: Record<string, unknown> }> =
    [];
  let failNextService = false;
  let wsShouldFail = true;

  const card = new KrautControlSettingsCard();
  assert.equal(card.getCardSize(), 6);

  await mountCard(card, {
    config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
    settle: false,
  });

  const { hass } = createMockHass({
    user: { id: "admin", is_admin: true },
    states: {
      "number.alpha_max_exhaust": { state: "80" },
      "switch.alpha_quiet": { state: "on" },
      "select.alpha_light_mode": { state: "manual_percent" },
    },
    callWS: () => {
      if (wsShouldFail) {
        throw new Error("backend unavailable");
      }
      return payload;
    },
    callService: async (domain, service, data) => {
      if (failNextService) {
        failNextService = false;
        throw new Error("write rejected");
      }
      serviceCalls.push({ domain, service, data: data || {} });
    },
  });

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
});

describe("Settings card inline option edits, confirmations & portability drawer", () => {
  function buildEditFlowPayload(): SettingsCatalogPayload {
    return makeCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "entry_stage2",
          name: "Edit Flow Tent",
          status_entity_id: undefined,
          modified_count: 3,
          groups: [
            makeSettingsGroup({
              key: "sensors_placement",
              title: "Sensors & Placement",
              icon: "mdi:thermometer-lines",
              modified_count: 1,
              rows: [
                makeSettingsRow({
                  id: "entry_stage2:fusion_strategy",
                  key: "fusion_strategy",
                  group: "sensors_placement",
                  label: "Sensor fusion strategy",
                  description: "How probes combine.",
                  value_display: "Worst-case conservative",
                  default_display: "Average",
                  is_modified: true,
                  is_expert: true,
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
                }),
              ],
            }),
            makeSettingsGroup({
              key: "quiet_hours",
              title: "Quiet Hours",
              icon: "mdi:weather-night",
              modified_count: 2,
              rows: [
                makeSettingsRow({
                  id: "entry_stage2:quiet_hours_enabled",
                  key: "quiet_hours_enabled",
                  group: "quiet_hours",
                  label: "Quiet-hours schedule",
                  description: "Arms quiet window.",
                  source: "live_control",
                  source_label: "Live control",
                  menu_path: "Live Config Entity",
                  default_display: "Off",
                  is_modified: true,
                  keywords: "quiet",
                  entry_id: "entry_stage2",
                  can_reset: true,
                  entity_control: {
                    entity_id: "switch.s2_quiet",
                    domain: "switch",
                    disabled_in_registry: false,
                    default_value: false,
                  },
                }),
                makeSettingsRow({
                  id: "entry_stage2:quiet_hours_start",
                  key: "quiet_hours_start",
                  group: "quiet_hours",
                  label: "Quiet-hours start",
                  description: "Start time.",
                  value_display: "21:30",
                  default_display: "22:00",
                  is_modified: true,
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
                }),
                makeSettingsRow({
                  id: "entry_stage2:quiet_max_fan_pct",
                  key: "quiet_max_fan_pct",
                  group: "quiet_hours",
                  label: "Quiet max exhaust",
                  description: "Max fan during quiet hours.",
                  value_display: "50%",
                  default_display: "50%",
                  unit: "%",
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
                }),
                makeSettingsRow({
                  id: "entry_stage2:propagation_dome_used",
                  key: "propagation_dome_used",
                  group: "quiet_hours",
                  label: "Propagation dome used",
                  description: "Dome toggle.",
                  value_display: "Off",
                  default_display: "Off",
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
                }),
                makeSettingsRow({
                  id: "entry_stage2:manual_hold_minutes",
                  key: "manual_hold_minutes",
                  group: "quiet_hours",
                  label: "Manual override hold",
                  description: "Hold duration.",
                  value_display: "30 min",
                  default_display: "30 min",
                  unit: "min",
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
                }),
              ],
            }),
          ],
        }),
      ],
    });
  }

  async function mountEditFlowCard(initialImportResp?: SettingsImportResultPayload) {
    const payload = buildEditFlowPayload();
    const exportResp: SettingsExportPayload = {
      schema_version: 1,
      exported_at_utc: "2026-06-15T12:00:00+00:00",
      growbox: "Edit Flow Tent",
      entry_id: "entry_stage2",
      diff_count: 2,
      diff: { fusion_strategy: "worst_case", quiet_hours_start: "21:30" },
      all_settings: { fusion_strategy: "worst_case", quiet_hours_start: "21:30" },
    };
    const state = {
      nextImportResp:
        initialImportResp ??
        ({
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
        } satisfies SettingsImportResultPayload),
    };
    stubObjectUrls(() => "blob:mock");
    const mock = createMockHass({
      user: { id: "admin", is_admin: true },
      states: { "switch.s2_quiet": { state: "on" } },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") return payload;
        if (msg.type === "kraut_control/update_setting") {
          const res: SettingsUpdateResultPayload = {
            ok: true,
            entry_id: String(msg.entry_id || "global"),
            key: String(msg.key),
            value: (msg.value as string | number | boolean) ?? "default",
            reloaded: msg.key === "manual_hold_minutes",
          };
          return res;
        }
        if (msg.type === "kraut_control/export_settings") return exportResp;
        if (msg.type === "kraut_control/import_settings") {
          return {
            ...state.nextImportResp,
            dry_run: Boolean(msg.dry_run),
            applied_count: msg.dry_run ? 0 : state.nextImportResp.changes.length,
          };
        }
        return {};
      },
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const updateCalls = () => mock.wsCalls.filter((c) => c.type === "kraut_control/update_setting");
    return { card, root: card.shadowRoot!, mock, state, updateCalls };
  }

  it("applies safe inline option edits and per-row resets immediately", async () => {
    const { card, root, mock, updateCalls } = await mountEditFlowCard();
    root.querySelector<HTMLButtonElement>('[data-option-switch="propagation_dome_used"]')!.click();
    await settle(card);
    expect(updateCalls().at(-1)).toEqual({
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
    expect(updateCalls().at(-1)).toMatchObject({ key: "quiet_hours_start", value: "22:15" });

    root.querySelector<HTMLButtonElement>('[data-option-inc="quiet_max_fan_pct"]')!.click();
    await settle(card);
    expect(updateCalls().at(-1)).toMatchObject({ key: "quiet_max_fan_pct", value: 55 });

    root.querySelector<HTMLButtonElement>('[data-reset-row="quiet_hours_enabled"]')!.click();
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "switch",
      service: "turn_off",
      serviceData: { entity_id: "switch.s2_quiet" },
    });

    root.querySelector<HTMLButtonElement>('[data-reset-row="quiet_hours_start"]')!.click();
    await settle(card);
    expect(updateCalls().at(-1)).toEqual({
      type: "kraut_control/update_setting",
      key: "quiet_hours_start",
      reset: true,
      entry_id: "entry_stage2",
    });
  });

  it("gates mid-run risky and reload-required edits behind inline confirmation bars", async () => {
    const { card, root, updateCalls } = await mountEditFlowCard();
    root.querySelector<HTMLButtonElement>('[data-nav-tab="group:sensors_placement"]')!.click();
    await card.updateComplete;

    const beforeRiskyCount = updateCalls().length;
    const fusionSel = root.querySelector<HTMLSelectElement>(
      '[data-option-select="fusion_strategy"]',
    )!;
    fusionSel.value = "canopy_priority";
    fusionSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    expect(updateCalls()).toHaveLength(beforeRiskyCount);
    expect(root.querySelector('[data-confirm-bar="fusion_strategy"]')).not.toBeNull();

    root.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!.click();
    await card.updateComplete;
    expect(root.querySelector('[data-confirm-bar="fusion_strategy"]')).toBeNull();
    expect(updateCalls()).toHaveLength(beforeRiskyCount);

    root.querySelector<HTMLButtonElement>('[data-reset-row="fusion_strategy"]')!.click();
    await card.updateComplete;
    expect(root.querySelector('[data-confirm-bar="fusion_strategy"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>("[data-confirm-apply]")!.click();
    await settle(card);
    expect(updateCalls().at(-1)).toEqual({
      type: "kraut_control/update_setting",
      key: "fusion_strategy",
      reset: true,
      entry_id: "entry_stage2",
    });

    root.querySelector<HTMLButtonElement>('[data-nav-tab="group:quiet_hours"]')!.click();
    await card.updateComplete;
    root.querySelector<HTMLButtonElement>("[data-expert-toggle]")!.click();
    await card.updateComplete;
    root.querySelector<HTMLButtonElement>('[data-option-inc="manual_hold_minutes"]')!.click();
    await card.updateComplete;
    const holdBar = root.querySelector('[data-confirm-bar="manual_hold_minutes"]')!;
    expect(holdBar.textContent).toContain("Reloads");
    holdBar.querySelector<HTMLButtonElement>("[data-confirm-apply]")!.click();
    await settle(card);
    expect(updateCalls().at(-1)).toMatchObject({ key: "manual_hold_minutes", value: 35 });
  });

  it("opens Export/Import drawer on demand, copies/downloads JSON, previews & confirms risky imports, and surfaces validation errors", async () => {
    const copiedTexts: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copiedTexts.push(text);
        },
      },
    });
    const { card, root, mock, state } = await mountEditFlowCard();

    expect(root.querySelector('[data-portability-drawer="entry_stage2"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-portability-toggle="entry_stage2"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-portability-drawer="entry_stage2"]')).not.toBeNull();
    expect(root.querySelector("[data-export-summary]")?.textContent).toContain("2 modified");

    root.querySelector<HTMLButtonElement>("[data-export-copy]")!.click();
    await settle(card);
    expect(copiedTexts).toHaveLength(1);
    expect(copiedTexts[0]).toContain('"fusion_strategy"');

    root.querySelector<HTMLButtonElement>("[data-export-download]")!.click();

    const ta = root.querySelector<HTMLTextAreaElement>("[data-import-textarea]")!;
    ta.value = "{broken";
    ta.dispatchEvent(new Event("input"));
    await card.updateComplete;
    root.querySelector<HTMLButtonElement>("[data-import-preview-btn]")!.click();
    await settle(card);
    expect(root.querySelector("[data-import-error]")).not.toBeNull();

    ta.value = JSON.stringify({ fusion_strategy: "average", temp_sensors: ["sensor.x"] });
    ta.dispatchEvent(new Event("input"));
    await card.updateComplete;
    root.querySelector<HTMLButtonElement>("[data-import-preview-btn]")!.click();
    await settle(card);
    expect(root.querySelector("[data-import-diff-table]")).not.toBeNull();
    expect(root.querySelector("[data-import-skipped]")?.textContent).toContain("temp_sensors");
    expect(root.querySelector('[data-diff-key="fusion_strategy"]')).not.toBeNull();

    root.querySelector<HTMLButtonElement>("[data-import-apply-btn]")!.click();
    await settle(card);
    expect(root.querySelector("[data-import-confirm-bar]")).not.toBeNull();
    expect(
      mock.wsCalls.find((c) => c.type === "kraut_control/import_settings" && c.dry_run === false),
    ).toBeUndefined();
    root.querySelector<HTMLButtonElement>("[data-import-confirm-apply]")!.click();
    await settle(card);
    expect(
      mock.wsCalls.find((c) => c.type === "kraut_control/import_settings" && c.dry_run === false),
    ).toBeDefined();

    state.nextImportResp = {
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
    root.querySelector<HTMLButtonElement>("[data-import-preview-btn]")!.click();
    await settle(card);
    expect(root.querySelector("[data-import-invalid]")?.textContent).toContain(
      "Value is outside the allowed range.",
    );
    expect(root.querySelector("[data-import-apply-btn]")).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-portability-toggle="entry_stage2"]')!.click();
    await card.updateComplete;
    expect(root.querySelector('[data-portability-drawer="entry_stage2"]')).toBeNull();
  });
});

test("kraut-control-settings-card renders not-found empty state cleanly", async () => {
  const card = await mountCard(KrautControlSettingsCard, {
    config: { type: "custom:kraut-control-settings-card", growbox: "Missing" },
    hass: createMockHass({
      user: { is_admin: true },
      payload: {
        found: false,
        language: "en",
        scope: "all",
        integration_url: "/config/integrations/integration/kraut_control",
        growboxes: [],
        empty_message: "No growbox matching Missing.",
      },
    }).hass,
  });
  assert.ok(card.shadowRoot?.querySelector(".kc-empty-state")?.textContent?.includes("Missing"));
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
  const card = await mountCard(KrautControlSettingsCard, {
    config: { type: "custom:kraut-control-settings-card" },
    hass: createMockHass({
      user: { is_admin: true },
      payload: catalogA,
      subscribe: {
        subscribeMessage: async (cb) => {
          const typedCb = cb as (payload: SettingsCatalogPayload) => void;
          pushCbs.push(typedCb);
          typedCb(catalogA);
          return () => {};
        },
      },
    }).hass,
  });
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
});

test("settings-card guards export races, surfaces non-ok import errors, diffs subscribed hass, and delays blob revoke", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { revoked: revokedUrls } = stubObjectUrls(() => "blob:settings-export");

  const catalog = makeCatalogPayload();
  const entryA = catalog.growboxes[0];
  const entryB = catalog.growboxes[1];
  const entryAId = entryA.entry_id;
  const entryBId = entryB.entry_id;

  let resolveExportA: ((v: unknown) => void) | null = null;
  const card = await mountCard(KrautControlSettingsCard, {
    config: { type: "custom:kraut-control-settings-card" },
    settle: false,
  });

  try {
    card.hass = createMockHass({
      user: { is_admin: true },
      states: { "sensor.unrelated": { state: "1" } },
      subscribe: {
        subscribeMessage: async (cb) => {
          (cb as (p: SettingsCatalogPayload) => void)(catalog);
          return () => {};
        },
      },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/export_settings") {
          if (msg.entry_id === entryAId) {
            return await new Promise<unknown>((res) => {
              resolveExportA = res;
            });
          }
          return {
            schema_version: 1,
            exported_at: "2026-06-15T12:00:00+00:00",
            growbox_name: entryB.name,
            diff_count: 1,
            options: { fusion_strategy: "median" },
            excluded_entity_keys: [],
          };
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
            };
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
          };
        }
        return catalog;
      },
    }).hass;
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
  const card = await mountCard(KrautControlSettingsCard, {
    config: { type: "custom:kraut-control-settings-card" },
    hass: createMockHass({
      user: { is_admin: true },
      payload: catalogWithBool,
      subscribe: {
        subscribeMessage: async (cb) => {
          const typedCb = cb as (payload: SettingsCatalogPayload) => void;
          pushCbs.push(typedCb);
          typedCb(catalogWithBool);
          return () => {};
        },
      },
    }).hass,
  });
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
});

describe("Settings card input guards, stepping, rail keyboard nav & async races", () => {
  async function mountStepperCard() {
    const slowHolder: { resolve: (() => void) | null } = { resolve: null };
    const catalog = makeCatalogPayload({
      global_group: makeSettingsGroup({
        key: "global",
        title: "All Growboxes (Global)",
        icon: "mdi:earth",
        modified_count: 1,
        rows: [
          makeSettingsRow({
            id: "global:register_sidebar_dashboard",
            key: "register_sidebar_dashboard",
            group: "global",
            label: "Sidebar dashboard",
            description: "Automatically register KrautControl in the sidebar.",
            value_display: "Mixed (1/2 growboxes)",
            default_display: "On",
            is_modified: true,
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
          }),
        ],
      }),
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "entry_step",
          name: "Stepper Tent",
          phase_label: "Early Flower",
          status_entity_id: undefined,
          modified_count: 1,
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              modified_count: 1,
              rows: [
                makeSettingsRow({
                  id: "entry_step:max_light_intensity",
                  key: "max_light_intensity",
                  group: "light_photoperiod",
                  label: "Max light intensity",
                  description: "Upper brightness cap.",
                  source: "live_control",
                  source_label: "Live control",
                  menu_path: "Live Config Entity",
                  value_display: "80%",
                  default_display: "100%",
                  unit: "%",
                  is_modified: true,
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
                }),
                makeSettingsRow({
                  id: "entry_step:heat_limited_light_max_cut_pct",
                  key: "heat_limited_light_max_cut_pct",
                  group: "light_photoperiod",
                  label: "Heat-limited light cut",
                  description: "P3 heat dimming budget.",
                  menu_path: "Options",
                  value_display: "0%",
                  default_display: "0%",
                  unit: "%",
                  is_expert: true,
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
                }),
                makeSettingsRow({
                  id: "entry_step:quiet_hours_start",
                  key: "quiet_hours_start",
                  group: "light_photoperiod",
                  label: "Quiet-hours start",
                  description: "Start time.",
                  menu_path: "Options",
                  value_display: "22:00",
                  default_display: "22:00",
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
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const card = new KrautControlSettingsCard();
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
    expect(card.getCardSize()).toBe(6);

    const mock = createMockHass<SettingsCatalogPayload>({
      user: { is_admin: true },
      states: { "number.step_max_light": { state: "80" } },
      payload: catalog,
      subscribe: true,
      callService: async (_domain, _service, data) => {
        if (slowHolder.resolve === null && data?.value === 75) {
          await new Promise<void>((res) => {
            slowHolder.resolve = res;
          });
        }
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/export_settings") {
          return {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: "Stepper Tent",
            entry_id: "entry_step",
            diff_count: 1,
            diff: {},
            all_settings: {},
          };
        }
        return catalog;
      },
    });
    await mountCard(card, { hass: mock.hass });
    return { card, root: card.shadowRoot!, catalog, mock, slowHolder };
  }

  it("shows mixed global bool, scoped aria-labels, empty-input snap-back, and repeated +/- confirm stepping", async () => {
    const { card, root, mock } = await mountStepperCard();
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    expect(
      scopeSel.querySelector<HTMLOptionElement>('option[value="global"]')?.textContent,
    ).toContain("(1)");
    scopeSel.value = "global";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);
    expect(root.querySelector("[data-mixed-value]")?.textContent?.trim()).toBe(
      "Mixed (1/2 growboxes)",
    );

    scopeSel.value = "entry_step";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);
    root.querySelector<HTMLButtonElement>("[data-expert-toggle]")!.click();
    await settle(card);

    expect(
      root.querySelector('[data-more-info="number.step_max_light"]')?.getAttribute("aria-label"),
    ).toContain("Max light intensity");
    expect(
      root.querySelector('[data-reset-row="max_light_intensity"]')?.getAttribute("aria-label"),
    ).toContain("100%");

    // Empty and no-op edits snap back without firing service/WS calls
    const liveInput = root.querySelector<HTMLInputElement>(
      '[data-inline-number="number.step_max_light"]',
    )!;
    liveInput.value = "";
    liveInput.dispatchEvent(new Event("change"));
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(0);
    expect(liveInput.value).toBe("80");

    liveInput.value = "80";
    liveInput.dispatchEvent(new Event("change"));
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(0);

    const optInput = root.querySelector<HTMLInputElement>(
      '[data-option-number="heat_limited_light_max_cut_pct"]',
    )!;
    optInput.value = "";
    optInput.dispatchEvent(new Event("change"));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]')).toBeNull();
    expect(optInput.value).toBe("0");

    const timeInput = root.querySelector<HTMLInputElement>(
      '[data-option-time="quiet_hours_start"]',
    )!;
    timeInput.value = "";
    timeInput.dispatchEvent(new Event("change"));
    await settle(card);
    expect(timeInput.value).toBe("22:00");
    expect(mock.wsCalls.filter((c) => c.type === "kraut_control/update_setting")).toHaveLength(0);

    // Repeated +/- stepping advances displayNum (0 -> 1 -> 2 -> 1 -> 0) and cancels confirm bar at 0
    const incBtn = root.querySelector<HTMLButtonElement>(
      '[data-option-inc="heat_limited_light_max_cut_pct"]',
    )!;
    const decBtn = root.querySelector<HTMLButtonElement>(
      '[data-option-dec="heat_limited_light_max_cut_pct"]',
    )!;
    expect(decBtn.disabled).toBe(true);
    incBtn.click();
    await settle(card);
    expect(optInput.value).toBe("1");
    expect(decBtn.disabled).toBe(false);
    expect(
      root.querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]')?.textContent,
    ).toContain("1%");

    incBtn.click();
    await settle(card);
    expect(optInput.value).toBe("2");
    expect(
      root.querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]')?.textContent,
    ).toContain("2%");

    decBtn.click();
    await settle(card);
    expect(optInput.value).toBe("1");
    decBtn.click();
    await settle(card);
    expect(optInput.value).toBe("0");
    expect(root.querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]')).toBeNull();
  });

  it("supports vertical rail keyboard navigation, display-only setConfig, oversized import rejection, live export refresh, and async race guard", async () => {
    const { card, root, catalog, mock, slowHolder } = await mountStepperCard();
    const tablist = root.querySelector<HTMLElement>('[role="tablist"]')!;
    expect(tablist.getAttribute("aria-orientation")).toBe("vertical");
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-nav-tab="changed"]')?.getAttribute("aria-selected")).toBe(
      "true",
    );
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await settle(card);
    expect(
      root.querySelector('[data-nav-tab="group:light_photoperiod"]')?.getAttribute("aria-selected"),
    ).toBe("true");
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await settle(card);
    expect(
      root.querySelector('[data-nav-tab="group:light_photoperiod"]')?.getAttribute("aria-selected"),
    ).toBe("true");

    // Display-only setConfig(show_header) must NOT trigger WS resubscribe/refetch
    const subCountBefore = mock.subMessages.length;
    const wsCountBefore = mock.wsCalls.length;
    card.setConfig({
      type: "custom:kraut-control-settings-card",
      scope: "all",
      language: "en",
      show_header: false,
    });
    await settle(card);
    expect(mock.subMessages).toHaveLength(subCountBefore);
    expect(mock.wsCalls).toHaveLength(wsCountBefore);
    expect(root.querySelector(".kc-card-header")).toBeNull();

    // Oversized import file is rejected with import_file_too_large error
    root.querySelector<HTMLButtonElement>('[data-portability-toggle="entry_step"]')!.click();
    await settle(card);
    const fileInput = root.querySelector<HTMLInputElement>("[data-import-file]")!;
    Object.defineProperty(fileInput, "files", {
      configurable: true,
      value: [{ size: MAX_IMPORT_FILE_BYTES + 1, text: async () => "{}" }],
    });
    fileInput.dispatchEvent(new Event("change"));
    await settle(card);
    expect(root.querySelector("[data-import-error]")?.textContent).toContain("256 KB");
    expect(root.querySelector("[data-import-textarea]")?.getAttribute("aria-invalid")).toBe("true");

    // Export data auto-refreshes silently when a catalog push arrives with drawer open
    const exportCountBefore = mock.wsCalls.filter(
      (c) => c.type === "kraut_control/export_settings",
    ).length;
    mock.pushEvent(catalog);
    await settle(card);
    expect(mock.wsCalls.filter((c) => c.type === "kraut_control/export_settings")).toHaveLength(
      exportCountBefore + 1,
    );

    // Target change while a service call is in flight suppresses late error/toast
    root.querySelector<HTMLButtonElement>('[data-step-dec="number.step_max_light"]')!.click();
    await settle(card);
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "global", language: "en" });
    slowHolder.resolve?.();
    await settle(card);
    expect(root.querySelector(".kc-alert.is-error")).toBeNull();

    // Non-admin hass drops getCardSize() to 2 and shows admin-blocked state
    card.hass = { ...mock.hass, user: { is_admin: false } };
    await settle(card);
    expect(card.getCardSize()).toBe(2);
    expect(root.querySelector("[data-admin-blocked]")).not.toBeNull();
  });

  it("ignores detached import file reads after await file.text() settles", async () => {
    const { card, root } = await mountStepperCard();
    root.querySelector<HTMLButtonElement>('[data-portability-toggle="entry_step"]')!.click();
    await settle(card);

    let resolveFileText!: (value: string) => void;
    let rejectFileText!: (err: Error) => void;
    const fileInput = root.querySelector<HTMLInputElement>("[data-import-file]")!;
    Object.defineProperty(fileInput, "files", {
      configurable: true,
      value: [
        {
          size: 32,
          text: () =>
            new Promise<string>((res, rej) => {
              resolveFileText = res;
              rejectFileText = rej;
            }),
        },
      ],
    });
    fileInput.dispatchEvent(new Event("change"));
    card.remove();
    resolveFileText('{"quiet_hours_start":"21:00"}');
    await settle(card);
    const textarea = root.querySelector<HTMLTextAreaElement>("[data-import-textarea]")!;
    expect(textarea.value).toBe("");
    expect(root.querySelector("[data-import-error]")).toBeNull();

    document.body.appendChild(card);
    await settle(card);
    fileInput.dispatchEvent(new Event("change"));
    card.remove();
    rejectFileText(new Error("read aborted"));
    await settle(card);
    expect(root.querySelector("[data-import-error]")).toBeNull();
  });
});

describe("Settings card paired range controls, inactive blocks, shared Lung Room & standalone topic scope", () => {
  function buildPairedCatalog(): SettingsCatalogPayload {
    const sharedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      modified_count: 1,
      room_key: "grow_room",
      shared_tents: ["Tent 1", "Tent 2"],
      rows: [
        makeSettingsRow({
          id: "t1:lung_room_identity",
          key: "lung_room_identity",
          group: "lung_room",
          label: "Room",
          description: "Shared room name.",
          source: "subentry",
          source_label: "Sub-entry",
          menu_path: "Integration → Lung Room",
          value_display: "Grow Room",
          keywords: "lung room grow room",
          sub_block_id: "lr1",
          sub_block_label: "Grow Room",
        }),
        makeSettingsRow({
          id: "t1:lung_room_min_temp",
          key: "lung_room_min_temp",
          group: "lung_room",
          label: "Room min comfort temp",
          description: "Min room temp.",
          source: "live_control",
          source_label: "Live control",
          menu_path: "Lung Room Config Entity",
          value_display: "16.0 °C",
          default_display: "16.0 °C",
          unit: "°C",
          keywords: "room min temp",
          sub_block_id: "lr1",
          sub_block_label: "Grow Room",
          entity_control: {
            entity_id: "number.lr_min_temp",
            domain: "number",
            min: 10,
            max: 24,
            step: 0.5,
            unit: "°C",
            disabled_in_registry: false,
            default_value: 16,
          },
        }),
        makeSettingsRow({
          id: "t1:lung_room_max_temp",
          key: "lung_room_max_temp",
          group: "lung_room",
          label: "Room max comfort temp",
          description: "Max room temp.",
          source: "live_control",
          source_label: "Live control",
          menu_path: "Lung Room Config Entity",
          value_display: "25.0 °C",
          default_display: "26.0 °C",
          unit: "°C",
          is_modified: true,
          is_active_limit: true,
          effective_hint: "Currently capping room ventilation.",
          effective_tone: "warn",
          keywords: "room max temp",
          sub_block_id: "lr1",
          sub_block_label: "Grow Room",
          can_reset: true,
          entity_control: {
            entity_id: "number.lr_max_temp",
            domain: "number",
            min: 18,
            max: 32,
            step: 0.5,
            unit: "°C",
            disabled_in_registry: false,
            default_value: 26,
          },
        }),
      ],
    });

    return makeCatalogPayload({
      language: "de",
      global_group: makeSettingsGroup({
        key: "global",
        title: "Alle Growboxen (Global)",
        icon: "mdi:earth",
        rows: [
          makeSettingsRow({
            id: "global:ui_language",
            key: "ui_language",
            group: "global",
            label: "Sprache",
            description: "HA-Profilsprache.",
            source_label: "Optionen",
            menu_path: "HA-Profil",
            value_display: "Deutsch",
            keywords: "sprache",
          }),
        ],
      }),
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "t1",
          name: "Tent 1",
          phase: "late_flower",
          phase_label: "Späte Blüte",
          status_entity_id: undefined,
          groups: [
            makeSettingsGroup({
              title: "Abluft & AKF",
              rows: [
                makeSettingsRow({
                  id: "t1:min_exhaust_speed",
                  key: "min_exhaust_speed",
                  label: "Minimale Abluft",
                  description: "Untergrenze.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "25\u00a0%",
                  default_display: "25\u00a0%",
                  unit: "%",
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
                }),
                makeSettingsRow({
                  id: "t1:max_exhaust_speed",
                  key: "max_exhaust_speed",
                  label: "Maximale Abluft",
                  description: "Obergrenze.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "100\u00a0%",
                  default_display: "100\u00a0%",
                  unit: "%",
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
                }),
              ],
            }),
            makeSettingsGroup({
              key: "climate_vpd",
              title: "Klima & Blatt-VPD",
              icon: "mdi:thermometer-water",
              rows: [
                makeSettingsRow({
                  id: "t1:day_temp_offset",
                  key: "day_temp_offset",
                  group: "climate_vpd",
                  label: "Tag-Temperatur-Offset",
                  description: "Tag-Offset.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "0,0 °C",
                  default_display: "0,0 °C",
                  unit: "°C",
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
                }),
                makeSettingsRow({
                  id: "t1:manual_target_temp",
                  key: "manual_target_temp",
                  group: "climate_vpd",
                  label: "Manuelle Zieltemperatur",
                  description: "Manuelle Temp.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "24,0 °C",
                  default_display: "24,0 °C",
                  unit: "°C",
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
                }),
                makeSettingsRow({
                  id: "t1:day_leaf_temp_offset",
                  key: "day_leaf_temp_offset",
                  group: "climate_vpd",
                  label: "Blatt-Offset Tag",
                  description: "Blatt-Offset.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "-1,5 °C",
                  default_display: "-1,5 °C",
                  unit: "°C",
                  is_modified: true,
                  is_expert: true,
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
                }),
              ],
            }),
            makeSettingsGroup({
              key: "quiet_hours",
              title: "Nachtruhe",
              icon: "mdi:weather-night",
              rows: [
                makeSettingsRow({
                  id: "t1:quiet_hours_start",
                  key: "quiet_hours_start",
                  group: "quiet_hours",
                  label: "Nachtruhe Start",
                  description: "Startzeit.",
                  source_label: "Optionen",
                  menu_path: "Optionen",
                  value_display: "22:00",
                  default_display: "22:00",
                  keywords: "nachtruhe start",
                  entry_id: "t1",
                  option_control: {
                    value_type: "time",
                    raw_value: "22:00",
                    default_value: "22:00",
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "t1:quiet_hours_end",
                  key: "quiet_hours_end",
                  group: "quiet_hours",
                  label: "Nachtruhe Ende",
                  description: "Endzeit.",
                  source_label: "Optionen",
                  menu_path: "Optionen",
                  value_display: "07:00",
                  default_display: "07:00",
                  keywords: "nachtruhe ende",
                  entry_id: "t1",
                  option_control: {
                    value_type: "time",
                    raw_value: "07:00",
                    default_value: "07:00",
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
              ],
            }),
            sharedLrGroup,
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "t2",
          name: "Tent 2",
          phase: "drying",
          phase_label: "Trocknung",
          status_entity_id: undefined,
          groups: [sharedLrGroup],
        }),
      ],
    });
  }

  it("renders paired Min/Max & Start/End range controls and collapses inactive blocks", async () => {
    const payload = buildPairedCatalog();
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "de" },
      hass: createMockHass({
        language: "de",
        user: { id: "admin", is_admin: true },
        states: {
          "number.t1_min_exh": { state: "25" },
          "number.t1_max_exh": { state: "100" },
          "number.lr_min_temp": { state: "16" },
          "number.lr_max_temp": { state: "25" },
        },
        payload,
      }).hass,
    });
    const root = card.shadowRoot!;

    expect(root.querySelector('[data-pair-id="exhaust_speed"]')).not.toBeNull();
    expect(root.querySelector('[data-row-key="min_exhaust_speed"]')).not.toBeNull();
    expect(root.querySelector('[data-row-key="max_exhaust_speed"]')).not.toBeNull();
    expect(
      root.querySelector('[data-row-key="min_exhaust_speed"] [data-row-desc]')?.textContent?.trim(),
    ).toBe("Untergrenze.");

    const mobileSel = root.querySelector<HTMLSelectElement>("[data-mobile-category-select]")!;
    mobileSel.value = "group:climate_vpd";
    mobileSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    expect(
      root.querySelector('[data-row-key="day_temp_offset"] [data-row-desc]')?.textContent?.trim(),
    ).toBe("Tag-Offset.");
    const tipText = root
      .querySelector('[data-row-key="day_temp_offset"] kc-tooltip')
      ?.getAttribute("text");
    expect(tipText).toContain("number.t1_day_off");
    expect(tipText).not.toContain("Tag-Offset.");
    expect(
      root.querySelector<HTMLDetailsElement>('[data-inactive-group="manual_targets"]')?.open,
    ).toBe(false);
    expect(
      root.querySelector<HTMLDetailsElement>('[data-inactive-group="leaf_temp_offsets"]')?.open,
    ).toBe(false);

    root.querySelector<HTMLButtonElement>('[data-nav-tab="group:quiet_hours"]')!.click();
    await card.updateComplete;
    expect(root.querySelector('[data-pair-id="quiet_hours_window"]')).not.toBeNull();
  });

  it("elevates shared Lung Room scope, deduplicates search results, auto-opens inactive matches, and supports standalone topic scope", async () => {
    const payload = buildPairedCatalog();
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "de" },
      hass: createMockHass({
        language: "de",
        user: { id: "admin", is_admin: true },
        states: {
          "number.t1_min_exh": { state: "25" },
          "number.t1_max_exh": { state: "100" },
          "number.lr_min_temp": { state: "16" },
          "number.lr_max_temp": { state: "25" },
        },
        payload,
      }).hass,
    });
    const root = card.shadowRoot!;

    root.querySelector<HTMLButtonElement>('[data-jump-scope="lung_room:grow_room"]')!.click();
    await card.updateComplete;
    expect(root.querySelector('[data-tier-section="lung_room:grow_room"]')).not.toBeNull();
    expect(root.querySelector("[data-shared-tents-badge]")?.textContent).toContain(
      "Tent 1, Tent 2",
    );
    expect(root.querySelector('[data-pair-id="lung_room_temp"]')).not.toBeNull();
    expect(root.querySelector("[data-active-limits-banner]")).not.toBeNull();

    // Global search returns exactly ONE deduplicated Lung Room match
    const search = root.querySelector<HTMLInputElement>("[data-settings-search]")!;
    search.value = "room max temp";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    expect(root.querySelectorAll('[data-row-key="lung_room_max_temp"]')).toHaveLength(1);

    // Searching an inactive manual setting auto-opens its collapsed <details> block
    search.value = "manuell temperatur";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;
    expect(
      root.querySelector<HTMLDetailsElement>('[data-inactive-group="manual_targets"]')?.open,
    ).toBe(true);
    search.value = "";
    search.dispatchEvent(new Event("input"));
    await card.updateComplete;

    // Standalone single topic-group scope renders cleanly without Master-Detail rail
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
    card.hass = createMockHass({
      language: "de",
      user: { id: "admin", is_admin: true },
      states: { "number.t1_min_exh": { state: "25" }, "number.t1_max_exh": { state: "100" } },
      payload: singleGroupPayload,
    }).hass;
    await settle(card);
    expect(root.querySelector(".sh-rail")).toBeNull();
    expect(root.querySelector('[data-pair-id="exhaust_speed"]')).not.toBeNull();
  });

  it("supports gradual lights-on shift scheduling, empty-string guard, inline confirm, and active-shift cancel", async () => {
    // Pure validator checks: exact bounds 5/120, integer step 12, invalid HH:MM / "24:00"
    expect(validateLightsOnShiftInput("08:00", "30", "06:00")).toMatchObject({
      valid: true,
      normalizedTarget: "08:00",
      stepMinutes: 30,
      sameAsCurrent: false,
    });
    expect(validateLightsOnShiftInput("08:00", "5", "06:00")).toMatchObject({
      valid: true,
      stepMinutes: 5,
    });
    expect(validateLightsOnShiftInput("08:00", "120", "06:00")).toMatchObject({
      valid: true,
      stepMinutes: 120,
    });
    expect(validateLightsOnShiftInput("08:00", "12", "06:00")).toMatchObject({
      valid: true,
      stepMinutes: 12,
    });
    expect(validateLightsOnShiftInput("08:00", "", "06:00").valid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "   ", "06:00").stepValid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "4", "06:00").stepValid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "121", "06:00").stepValid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "15.5", "06:00").stepValid).toBe(false);
    expect(validateLightsOnShiftInput("06:00", "30", "06:00")).toMatchObject({
      valid: false,
      sameAsCurrent: true,
    });
    expect(validateLightsOnShiftInput("24:00", "30", "06:00").timeValid).toBe(false);
    expect(validateLightsOnShiftInput("99:99", "30", "06:00").timeValid).toBe(false);
    expect(validateLightsOnShiftInput("bad", "30", "06:00").timeValid).toBe(false);

    const lightCatalog = makeCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "e_light_1",
          name: "Flower Tent",
          status_entity_id: "sensor.flower_tent_status",
          view_path: "/kraut-control/flower-tent",
          active_lights_on_shift: null,
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "e_light_1:lights_on_time",
                  key: "lights_on_time",
                  group: "light_photoperiod",
                  label: "Lights-on time",
                  description: "Configured daily start of photoperiod.",
                  value_display: "06:00",
                  default_display: "06:00",
                  entry_id: "e_light_1",
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const mock = createMockHass<SettingsCatalogPayload>({
      language: "en",
      user: { id: "admin", is_admin: true },
      payload: lightCatalog,
      subscribe: true,
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = card.shadowRoot!;

    // Context bar interpolates actual growbox name (never literal "{growbox}")
    const openTentBtn = root.querySelector<HTMLButtonElement>('[data-open-operational="growbox"]');
    expect(openTentBtn?.textContent).toContain("Open Flower Tent");
    expect(openTentBtn?.textContent).not.toContain("{growbox}");

    // Panel starts closed (zero clutter)
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();
    const toggleBtn = root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!;
    toggleBtn.click();
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();

    // Initially target matches current 06:00 -> Schedule disabled, #sh-shift-same-time-note (role="status") linked
    const schedBtn = () =>
      root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!;
    const timeIn = root.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    const stepIn = root.querySelector<HTMLInputElement>('[data-shift-step-minutes="true"]')!;
    expect(stepIn.getAttribute("step")).toBe("1");
    expect(schedBtn().disabled).toBe(true);
    const sameNoteRegion = root.getElementById("sh-shift-same-time-note");
    expect(sameNoteRegion?.getAttribute("role")).toBe("status");
    expect(timeIn.getAttribute("aria-describedby")).toBe("sh-shift-same-time-note");
    expect(root.querySelector('[data-shift-same-time="true"]')).not.toBeNull();

    // When BOTH time and step are invalid, each input points to its own separate error ID inside .kc-live-region
    Object.defineProperty(timeIn, "value", { value: "24:00", configurable: true, writable: true });
    timeIn.dispatchEvent(new Event("input"));
    stepIn.value = "";
    stepIn.dispatchEvent(new Event("input"));
    await settle(card);
    expect(schedBtn().disabled).toBe(true);
    expect(timeIn.getAttribute("aria-describedby")).toBe("sh-shift-time-err");
    expect(stepIn.getAttribute("aria-describedby")).toBe("sh-shift-step-err");
    expect(root.getElementById("sh-shift-time-err")).not.toBeNull();
    expect(root.getElementById("sh-shift-step-err")).not.toBeNull();
    delete (timeIn as unknown as Record<string, unknown>).value;

    // Entering valid target + step 12 (non-multiple of 5) enables Schedule -> confirm bar -> document Escape dismisses -> confirm calls service
    timeIn.value = "08:00";
    timeIn.dispatchEvent(new Event("input"));
    stepIn.value = "12";
    stepIn.dispatchEvent(new Event("input"));
    await settle(card);
    expect(schedBtn().disabled).toBe(false);

    schedBtn().click();
    await settle(card);
    const confirmBar = root.querySelector<HTMLElement>('[data-shift-confirm-bar="true"]');
    expect(confirmBar?.getAttribute("role")).toBe("alertdialog");

    // Pressing Escape on document (focus outside <ha-card>) dismisses schedule confirm bar cleanly
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).toBeNull();

    schedBtn().click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-confirm-yes="true"]')!.click();
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(1);
    expect(mock.serviceCalls[0]).toEqual({
      domain: "kraut_control",
      service: "shift_lights_on_time",
      serviceData: { target_time: "08:00", max_minutes_per_day: 12, cancel: false },
      target: { entity_id: "sensor.flower_tent_status" },
    });
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();

    // Push active shift -> shows summary + inline cancel confirmation + focus return to shift toggle
    mock.pushEvent({
      ...lightCatalog,
      growboxes: [
        {
          ...lightCatalog.growboxes[0],
          active_lights_on_shift: {
            start_time: "06:00",
            current_time: "06:20",
            target_time: "08:00",
            max_minutes_per_day: 20,
            direction: "later",
            completed_steps: 1,
            total_steps: 6,
          },
        },
      ],
    });
    await settle(card);
    const activeShiftEl = root.querySelector<HTMLElement>('[data-settings-active-shift="true"]');
    expect(activeShiftEl?.textContent).toContain("06:20 → 08:00");
    expect(activeShiftEl?.textContent).toContain("1/6");

    // Clicking Cancel shift opens inline confirmation instead of firing service immediately
    const cancelBtn = root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!;
    cancelBtn.click();
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(1);
    expect(cancelBtn.getAttribute("aria-expanded")).toBe("true");
    const cancelConfirmBar = root.querySelector<HTMLElement>(
      '[data-shift-cancel-confirm-bar="true"]',
    );
    expect(cancelConfirmBar?.getAttribute("role")).toBe("alertdialog");

    // Escape on document dismisses cancel confirmation cleanly
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).toBeNull();

    // Re-open cancel confirm and confirm -> executes service and restores focus to shift toggle
    cancelBtn.click();
    await settle(card);
    let toggleFocused = false;
    const toggleEl = root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!;
    toggleEl.focus = () => {
      toggleFocused = true;
    };
    root.querySelector<HTMLButtonElement>('[data-shift-cancel-confirm-yes="true"]')!.click();
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(2);
    expect(mock.serviceCalls[1]).toEqual({
      domain: "kraut_control",
      service: "shift_lights_on_time",
      serviceData: { cancel: true },
      target: { entity_id: "sensor.flower_tent_status" },
    });
    expect(toggleFocused).toBe(true);
  });

  it("handles shift errors, Escape priority, cross-scope search shifts, disconnect reset, and German locale", async () => {
    let failService = true;
    const multiCatalog = makeCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "tent_1",
          name: "Tent One",
          status_entity_id: "sensor.t1_status",
          view_path: null,
          active_lights_on_shift: {
            start_time: "06:00",
            current_time: "06:15",
            target_time: "08:00",
            max_minutes_per_day: 15,
            direction: "later",
            completed_steps: 1,
            total_steps: 8,
          },
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Licht & Photoperiode",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "tent_1:lights_on_time",
                  key: "lights_on_time",
                  group: "light_photoperiod",
                  label: "Einschaltzeit",
                  value_display: "06:00",
                  entry_id: "tent_1",
                  keywords: "lights on einschaltzeit",
                }),
                makeSettingsRow({
                  id: "tent_1:propagation_dome",
                  key: "propagation_dome",
                  group: "light_photoperiod",
                  label: "Anzuchthaube",
                  value_display: "Aus",
                  entry_id: "tent_1",
                  requires_reload: true,
                  option_control: {
                    value_type: "bool",
                    raw_value: false,
                    default_value: false,
                    mid_run_risky: true,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "tent_1:light_pct",
                  key: "light_pct",
                  group: "light_photoperiod",
                  label: "Lichtleistung",
                  value_display: "80 %",
                  entry_id: "tent_1",
                  entity_control: {
                    entity_id: "number.t1_light",
                    domain: "number",
                    min: 0,
                    max: 100,
                    step: 5,
                    unit: "%",
                    disabled_in_registry: false,
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "exhaust",
              title: "Abluft",
              icon: "mdi:fan",
              rows: [
                makeSettingsRow({
                  id: "tent_1:max_exhaust",
                  key: "max_exhaust",
                  group: "exhaust",
                  label: "Max. Abluft",
                  value_display: "80 %",
                  entry_id: "tent_1",
                  keywords: "abluft exhaust",
                }),
              ],
            }),
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "tent_2",
          name: "Tent Two",
          status_entity_id: "sensor.t2_status",
          view_path: null,
          active_lights_on_shift: null,
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Licht & Photoperiode",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "tent_2:lights_on_time",
                  key: "lights_on_time",
                  group: "light_photoperiod",
                  label: "Einschaltzeit",
                  value_display: "07:00",
                  entry_id: "tent_2",
                  keywords: "lights on einschaltzeit",
                }),
              ],
            }),
          ],
        }),
      ],
      lung_rooms_path: null,
    });

    const calledTargets: Array<{ target?: Record<string, unknown>; cancel: unknown }> = [];
    let pendingResolve: (() => void) | null = null;
    const mock = createMockHass<SettingsCatalogPayload>({
      language: "de",
      user: { id: "admin", is_admin: true },
      states: {
        "number.t1_light": { state: "80" },
        "sensor.t1_status": {
          state: "optimal",
          attributes: {
            lights_on_shift: {
              current_time: "06:15",
              target_time: "08:00",
              completed_steps: 1,
              max_minutes_per_day: 15,
              total_steps: 8,
            },
          },
        },
      },
      payload: multiCatalog,
      subscribe: true,
      callService: async (_domain, _service, data, target) => {
        calledTargets.push({ target, cancel: data?.cancel });
        if (pendingResolve) {
          await new Promise<void>((resolve) => {
            pendingResolve = resolve;
          });
          return;
        }
        if (failService) {
          throw new Error("Shift service rejected");
        }
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "de" },
      hass: mock.hass,
    });
    const root = card.shadowRoot!;

    // view_path: null hides operational return button
    expect(root.querySelector('[data-open-operational="growbox"]')).toBeNull();
    // Mixed group reserves desktop alignment spacer on option row beside entity row
    expect(root.querySelector('[data-row-key="propagation_dome"] .sh-ctrl-spacer')).not.toBeNull();
    // German active shift summary formatting
    expect(root.querySelector('[data-settings-active-shift="true"]')?.textContent).toContain(
      "15\u00a0Min./Tag",
    );

    // Service error banner on schedule failure & cancel failure
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    const timeIn = root.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    timeIn.value = "09:00";
    timeIn.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-confirm-yes="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      "Lichtverschiebung fehlgeschlagen:",
    );
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Shift service rejected");

    // Cancel failure also renders error banner
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-cancel-confirm-yes="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Shift service rejected");

    // Escape priority: option _confirm is dismissed BEFORE _shiftOpen
    root.querySelector<HTMLButtonElement>('[data-option-switch="propagation_dome"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="propagation_dome"]')).not.toBeNull();
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();
    root
      .querySelector("ha-card")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="propagation_dome"]')).toBeNull();
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();

    // When shift panel is not rendered (filtered out by search), Escape is NOT intercepted
    const search = root.querySelector<HTMLInputElement>("[data-settings-search]")!;
    search.value = "abluft";
    search.dispatchEvent(new Event("input"));
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();
    const escEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    root.querySelector("ha-card")!.dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(false);

    // Cross-scope search renders Gradual Shift controls for EVERY growbox's lights_on_time row
    failService = false;
    search.value = "einschaltzeit";
    search.dispatchEvent(new Event("input"));
    await settle(card);
    expect(root.querySelectorAll('[data-lights-on-shift-controls="true"]')).toHaveLength(2);
    const tent2Wrap = root.querySelector<HTMLElement>('[data-shift-entry="tent_2"]')!;
    tent2Wrap.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    const t2Time = tent2Wrap.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    t2Time.value = "09:30";
    t2Time.dispatchEvent(new Event("input"));
    await settle(card);
    tent2Wrap.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    tent2Wrap.querySelector<HTMLButtonElement>('[data-shift-confirm-yes="true"]')!.click();
    await settle(card);
    expect(calledTargets.at(-1)).toEqual({
      target: { entity_id: "sensor.t2_status" },
      cancel: false,
    });

    // Clear search and verify switching nav tab resets open shift panel
    search.value = "";
    search.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-nav-tab="group:exhaust"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-nav-tab="group:light_photoperiod"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();

    // Watch key detects changes in max_minutes_per_day / total_steps on subscribed hass update
    let watchRenders = 0;
    const origReq = card.requestUpdate.bind(card);
    card.requestUpdate = (...args: Parameters<typeof card.requestUpdate>) => {
      watchRenders += 1;
      return origReq(...args);
    };
    card.hass = {
      ...mock.hass,
      states: {
        ...mock.hass.states,
        "sensor.t1_status": {
          state: "optimal",
          attributes: {
            lights_on_shift: {
              current_time: "06:15",
              target_time: "08:00",
              completed_steps: 1,
              max_minutes_per_day: 30,
              total_steps: 4,
            },
          },
        },
      },
    };
    await card.updateComplete;
    expect(watchRenders).toBeGreaterThanOrEqual(1);
    card.requestUpdate = origReq;

    // Disconnect while shift request is busy resets _shiftBusy cleanly on reconnect
    pendingResolve = () => {};
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-cancel-confirm-yes="true"]')!.click();
    await card.updateComplete;
    expect(
      root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.disabled,
    ).toBe(true);
    card.remove();
    document.body.appendChild(card);
    await settle(card);
    expect(
      root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.disabled,
    ).toBe(false);
  });

  it("handles Tent C dedicated Lung Room priority, openLimits with 0 limits, showExpert preservation, single-scope isolation, and non-admin re-render guard", async () => {
    window.sessionStorage.clear();
    const sharedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      room_key: "main_room",
      shared_tents: ["Tent A", "Tent B"],
      rows: [
        makeSettingsRow({
          id: "lr:identity",
          key: "lung_room_identity",
          group: "lung_room",
          label: "Lung Room",
          value_display: "Main Room",
        }),
      ],
    });
    const dedicatedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      room_key: "basement_room",
      shared_tents: ["Tent C"],
      rows: [
        makeSettingsRow({
          id: "tent_c:lr_min",
          key: "lung_room_min_temp",
          group: "lung_room",
          label: "Basement Min Temp",
          value_display: "18 °C",
          entry_id: "tent_c",
        }),
      ],
    });
    const catalog = makeCatalogPayload({
      lung_rooms_path: null,
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "tent_a",
          name: "Tent A",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "tent_a:exh",
                  key: "max_exhaust",
                  group: "exhaust",
                  label: "Max Exhaust",
                  is_expert: true,
                }),
              ],
            }),
            sharedLrGroup,
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "tent_b",
          name: "Tent B",
          groups: [sharedLrGroup],
        }),
        makeSettingsGrowbox({
          entry_id: "tent_c",
          name: "Tent C",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "tent_c:exh",
                  key: "max_exhaust",
                  group: "exhaust",
                  label: "Tent C Exhaust",
                }),
              ],
            }),
            dedicatedLrGroup,
          ],
        }),
      ],
    });

    // 1) Tent C dedicated Lung Room handoff is NEVER hijacked onto Tent A/B shared Lung Room,
    //    AND saved showExpert: true is preserved across handoff!
    saveSettingsViewState({ scopeId: "tent_a", navKey: "group:exhaust", showExpert: true });
    requestSettingsHandoff({ scopeId: "tent_c", groupKey: "lung_room" });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: createMockHass({ user: { id: "admin", is_admin: true }, payload: catalog }).hass,
    });
    const root = card.shadowRoot!;
    expect(root.querySelector('[data-tier-section="tent_c"]')).not.toBeNull();
    expect(root.querySelector<HTMLSelectElement>("[data-scope-select]")?.value).toBe("tent_c");
    expect(
      root.querySelector('[data-nav-tab="group:lung_room"]')?.getAttribute("aria-selected"),
    ).toBe("true");
    expect(root.textContent).toContain("Basement Min Temp");
    expect(readSettingsViewState()?.showExpert).toBe(true);

    // Switching to shared lung room with lung_rooms_path: null hides return button
    root.querySelector<HTMLSelectElement>("[data-scope-select]")!.value = "lung_room:main_room";
    root
      .querySelector<HTMLSelectElement>("[data-scope-select]")!
      .dispatchEvent(new Event("change"));
    await settle(card);
    expect(root.querySelector('[data-open-operational="lung_rooms"]')).toBeNull();

    // 2) openLimits: true with 0 active limits renders #sh-nav-tab-limits (tabindex=0, no count badge) & mobile option
    requestSettingsHandoff({ scopeId: "tent_a", openLimits: true });
    const limitsCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: createMockHass({ user: { id: "admin", is_admin: true }, payload: catalog }).hass,
    });
    const lRoot = limitsCard.shadowRoot!;
    const limitsTab = lRoot.getElementById("sh-nav-tab-limits");
    expect(limitsTab).not.toBeNull();
    expect(limitsTab?.getAttribute("tabindex")).toBe("0");
    expect(limitsTab?.getAttribute("aria-selected")).toBe("true");
    expect(limitsTab?.querySelector(".sh-rail-count")).toBeNull();
    expect(lRoot.getElementById("sh-detail-panel")?.getAttribute("aria-labelledby")).toBe(
      "sh-nav-tab-limits",
    );
    const mobLimitsOpt = lRoot.querySelector<HTMLOptionElement>(
      '[data-mobile-category-select] option[value="limits"]',
    );
    expect(mobLimitsOpt).not.toBeNull();
    expect(mobLimitsOpt?.textContent?.trim()).toBe("Active limits");
    expect(lRoot.querySelector('[data-empty-smart-view="limits"]')).not.toBeNull();

    // 3) Single-scope standalone settings card neither consumes hub handoff nor overwrites saved hub state
    saveSettingsViewState({ scopeId: "tent_c", navKey: "group:lung_room", showExpert: true });
    requestSettingsHandoff({ scopeId: "tent_a", groupKey: "exhaust" });
    const singleScopeCard = await mountCard(KrautControlSettingsCard, {
      config: {
        type: "custom:kraut-control-settings-card",
        scope: "exhaust",
        growbox: "Tent A",
        language: "en",
      },
      hass: createMockHass({
        user: { id: "admin", is_admin: true },
        payload: { ...catalog, scope: "exhaust", global_group: null },
      }).hass,
    });
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "tent_a", groupKey: "exhaust" });
    singleScopeCard.shadowRoot!.querySelector<HTMLButtonElement>("[data-expert-toggle]")?.click();
    await settle(singleScopeCard);
    expect(readSettingsViewState()).toEqual({
      scopeId: "tent_c",
      navKey: "group:lung_room",
      showExpert: true,
    });

    // 4) Non-admin re-render guard skips repeated same-language hass ticks and updates on language change
    const noopWs = async <T>(): Promise<T> => ({}) as T;
    const nonAdminCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all" },
      hass: {
        language: "en",
        user: { id: "viewer", is_admin: false },
        states: {},
        callWS: noopWs,
      },
    });
    let nonAdminRenders = 0;
    const origNaReq = nonAdminCard.requestUpdate.bind(nonAdminCard);
    nonAdminCard.requestUpdate = (...args: Parameters<typeof nonAdminCard.requestUpdate>) => {
      nonAdminRenders += 1;
      return origNaReq(...args);
    };
    nonAdminCard.hass = {
      language: "en",
      user: { id: "viewer", is_admin: false },
      states: { "sensor.tick": { state: "1" } },
      callWS: noopWs,
    };
    nonAdminCard.hass = {
      language: "en",
      user: { id: "viewer", is_admin: false },
      states: { "sensor.tick": { state: "2" } },
      callWS: noopWs,
    };
    await nonAdminCard.updateComplete;
    expect(nonAdminRenders).toBe(0);

    nonAdminCard.hass = {
      language: "de",
      user: { id: "viewer", is_admin: false },
      states: { "sensor.tick": { state: "3" } },
      callWS: noopWs,
    };
    await nonAdminCard.updateComplete;
    expect(nonAdminRenders).toBe(1);
    expect(nonAdminCard.shadowRoot!.textContent).toContain("Administratorrechte erforderlich");
  });
});
