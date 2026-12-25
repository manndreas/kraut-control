import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KrautControlActuatorsCard } from "../src/cards/actuators/actuators-card.ts";
import { KrautControlCameraCard } from "../src/cards/camera/camera-card.ts";
import { KrautControlCuringCard } from "../src/cards/curing/curing-card.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import { KrautControlFieldGuideCard } from "../src/cards/field_guide/field-guide-card.ts";
import { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import { KrautControlOverviewCard } from "../src/cards/overview/overview-card.ts";
import { KrautControlPhaseTipCard } from "../src/cards/phase_tip/phase-tip-card.ts";
import { akfTone } from "../src/cards/run/helpers.ts";
import { KrautControlRunCard } from "../src/cards/run/run-card.ts";
import { KrautControlSettingsCard } from "../src/cards/settings/settings-card.ts";
import { KrautControlStatusCard } from "../src/cards/status/status-card.ts";
import {
  consumeFieldGuideDeepLink,
  consumeJournalHandoff,
  consumeRunHandoff,
  consumeSettingsHandoff,
  dispatchScrollToRun,
  KC_SCROLL_TO_RUN_EVENT,
  readLastActiveGrowbox,
  registerFullRunCard,
  rememberActiveGrowbox,
  requestFieldGuideDeepLink,
  requestJournalHandoff,
  requestRunHandoff,
  requestSettingsHandoff,
} from "../src/shared/nav_handoff.ts";
import type { FieldGuideConfig, PhaseTipPayload } from "../src/types.ts";
import { waitForTabReady } from "./_field_guide_test_helpers.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeActuatorDevice,
  makeActuatorsPayload,
  makeCameraItem,
  makeCameraPayload,
  makeCuringDrying,
  makeCuringPayload,
  makeJournalPayload,
  makeOverviewPayload,
  makePhaseTipPayload,
  makeRunCarbonFilter,
  makeRunEnergy,
  makeRunPayload,
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
  makeStatusTelemetryPayload,
} from "./fixtures/payloads.ts";

describe("Wave 1B cross-tab handoffs, AKF fixes, and admin gating", () => {
  const pushedPaths: string[] = [];

  beforeEach(() => {
    window.sessionStorage.clear();
    pushedPaths.length = 0;
    vi.spyOn(window.history, "pushState").mockImplementation((_data, _unused, url) => {
      pushedPaths.push(String(url));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it("status-card merges/dedups telemetry AKF alert, remembers active growbox, and gates admin/nav chips", async () => {
    const telemetry = makeStatusTelemetryPayload({
      entry_id: "tent_alpha",
      growbox: "Alpha Tent",
      devices_path: "/kraut-control/alpha-devices",
      journal_path: "/kraut-control/alpha-journal",
      settings_path: "/kraut-control/settings",
      carbon_filter_replace: {
        wear_hours: 7200,
        max_hours: 8000,
        wear_pct: 90,
        status: "replace",
        severity: "warning",
        detail: "90% wear (7200 / 8000 h)",
        entity_id: null,
        navigation_path: "/kraut-control/alpha-journal",
      },
    });

    const { hass } = createMockHass({
      user: { is_admin: true },
      states: {
        "sensor.alpha_status": {
          state: "dehumidifying",
          attributes: {
            excluded_actuators_count: 1,
            excluded_actuator_names: ["Humidifier"],
            limited_actuators: [
              {
                role: "exhaust_fan",
                role_label: "Exhaust fan",
                kind: "quiet_hours",
                unconstrained_pct: 80,
                applied_pct: 40,
                relevant: true,
                safety_purge_capped: false,
              },
            ],
            action_hints: [
              {
                code: "check_filter",
                severity: "warning",
                title: "Check carbon filter",
                detail: "90% wear",
              },
            ],
          },
        },
        // Enabled legacy AKF wear entity too -> must deduplicate so only 1 AKF alert renders!
        "sensor.alpha_akf_wear": { state: "7200", attributes: { wear_pct: 90 } },
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/status_telemetry") return telemetry;
        return { found: false };
      },
    });

    const card = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.alpha_status",
        growbox: "Alpha Tent",
        show_telemetry: true,
        alerts: [
          {
            entity: "sensor.alpha_akf_wear",
            kind: "carbon_filter_replace",
            above: 80,
          },
        ],
      },
      hass,
    });
    const root = card.shadowRoot!;

    // Active growbox remembered from telemetry
    expect(readLastActiveGrowbox()).toEqual({ entryId: "tent_alpha", growbox: "Alpha Tent" });

    // Deduplicated to a single AKF alert even when both telemetry & entity alert exist
    const akfAlerts = root.querySelectorAll<HTMLButtonElement>(
      'button[data-alert-kind="carbon_filter_replace"]',
    );
    expect(akfAlerts).toHaveLength(1);
    akfAlerts[0].click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/alpha-journal");
    expect(consumeRunHandoff("tent_alpha")).toEqual({
      entryId: "tent_alpha",
      tab: "overview",
      scrollTo: "akf",
    });

    // Admin user gets clickable "Limited by your settings" button -> openLimits handoff
    const limBtn = root.querySelector<HTMLButtonElement>('button[data-limited-settings="info"]');
    expect(limBtn).not.toBeNull();
    limBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "tent_alpha",
      openLimits: true,
    });

    // Paused devices chip navigates to devices_path
    const pausedBtn = root.querySelector<HTMLButtonElement>('button[data-paused-count="1"]');
    expect(pausedBtn).not.toBeNull();
    pausedBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/alpha-devices");

    // Action hint link navigates to journal + queues AKF handoff while preserving Snooze/Dismiss
    const hintLink = root.querySelector<HTMLButtonElement>(
      '[data-action-hint="check_filter"] button[data-action="navigate-hint"]',
    );
    expect(hintLink).not.toBeNull();
    expect(
      root.querySelector('[data-action-hint="check_filter"] [data-action="snooze-hint"]'),
    ).not.toBeNull();
    hintLink!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/alpha-journal");
    expect(consumeRunHandoff("tent_alpha")).toEqual({
      entryId: "tent_alpha",
      tab: "overview",
      scrollTo: "akf",
    });

    // Non-admin user receives read-only <span> for "Limited by your settings"
    card.hass = { ...hass, user: { is_admin: false } };
    await settle(card);
    expect(root.querySelector('button[data-limited-settings="info"]')).toBeNull();
    expect(root.querySelector('span[data-limited-settings="info"]')).not.toBeNull();
  });

  it("overview-card queues AKF handoff and admin-gates limited-settings chip", async () => {
    const payload = makeOverviewPayload({
      entry_id: "ov_entry",
      settings_path: "/kraut-control/settings",
      journal_path: "/kraut-control/ov-journal",
      alerts: [
        {
          kind: "carbon_filter_replace",
          severity: "warning",
          title: "Carbon filter wear high",
          detail: "88% wear",
          navigation_path: "/kraut-control/ov-journal",
        },
      ],
      status: {
        state: "dehumidifying",
        label: "Dehumidifying",
        reason: "RH high",
        priority: "P2",
        excluded_actuators_count: 0,
        excluded_actuator_names: [],
        timers: [],
        limited_actuators: [
          {
            actuator_id: "fan.exh",
            role: "exhaust_fan",
            role_label: "Exhaust",
            kind: "user_max",
            unconstrained_pct: 100,
            applied_pct: 60,
          },
        ],
      },
    });
    const { hass } = createMockHass({ user: { is_admin: true }, payload });
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Flower Tent 1" },
      hass,
    });
    const root = card.shadowRoot!;

    root.querySelector<HTMLButtonElement>(".ov-alert-main")?.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/ov-journal");
    expect(consumeRunHandoff("ov_entry")).toEqual({
      entryId: "ov_entry",
      tab: "overview",
      scrollTo: "akf",
    });

    const limBtn = root.querySelector<HTMLButtonElement>('button[data-limited-settings="info"]');
    expect(limBtn).not.toBeNull();
    limBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "ov_entry", openLimits: true });

    // Non-admin sees read-only chip
    card.hass = { ...hass, user: { is_admin: false } };
    await settle(card);
    expect(root.querySelector('button[data-limited-settings="info"]')).toBeNull();
    expect(root.querySelector('span[data-limited-settings="info"]')).not.toBeNull();
  });

  it("run-card aligns AKF severity, keeps compact AKF clickable without entity_id, shows journal counts, consumes handoffs, scrolls on event, and gates tariff edit", async () => {
    expect(akfTone("replace", "warning")).toBe("warn");
    expect(akfTone("warning", "error")).toBe("error");
    expect(akfTone("ok", "ok")).toBe("ok");

    // Compact mode: AKF clickable even when entity_id is null, plus journal counts subtitle
    const compactPayload = makeRunPayload({
      entry_id: "run_tent_1",
      journal_path: "/kraut-control/run-journal",
      journal_entry_count: 29,
      journal_photo_count: 5,
      carbon_filter: makeRunCarbonFilter({
        wear_pct: 86,
        status: "warning",
        severity: "warning",
        entity_id: null,
      }),
    });
    const compactCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", compact: true },
      hass: createMockHass({ payload: compactPayload }).hass,
    });
    const compactRoot = compactCard.shadowRoot!;
    expect(
      compactRoot.querySelector('[data-compact-journal-counts="true"]')?.textContent?.trim(),
    ).toBe("29 entries · 5 photos");
    const akfBtn = compactRoot.querySelector<HTMLButtonElement>('button[data-compact-akf="true"]');
    expect(akfBtn).not.toBeNull();
    expect(akfBtn!.querySelector(".run-akf-fill.is-warn")).not.toBeNull();
    expect(akfBtn!.querySelector(".run-status-icon.is-warn")).not.toBeNull();
    akfBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/run-journal");
    expect(consumeRunHandoff("run_tent_1")).toEqual({
      entryId: "run_tent_1",
      tab: "overview",
      scrollTo: "akf",
    });

    // Full mode: consumes handoff (switches to energy tab and scrolls section), handles kc-scroll-to-run, and renders admin-only tariff button
    requestRunHandoff({ entryId: "run_tent_1", tab: "energy", scrollTo: "energy" });
    const fullPayload = makeRunPayload({
      entry_id: "run_tent_1",
      settings_path: "/kraut-control/settings",
      energy: makeRunEnergy({ tariff_per_kwh: 0.32 }),
    });
    const fullMock = createMockHass({ user: { is_admin: true }, payload: fullPayload });
    const fullCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1" },
      hass: fullMock.hass,
    });
    const fullRoot = fullCard.shadowRoot!;
    expect(fullRoot.querySelector('#run-tab-energy[aria-selected="true"]')).not.toBeNull();
    expect(fullRoot.querySelector('[data-run-section="energy"]')).not.toBeNull();

    const tariffBtn = fullRoot.querySelector<HTMLButtonElement>('[data-action="edit-tariff"]');
    expect(tariffBtn).not.toBeNull();
    tariffBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "run_tent_1",
      groupKey: "auxiliary_safety",
      rowKey: "electricity_price_per_kwh",
    });

    // Non-admin hides tariff edit button
    fullCard.hass = { ...fullMock.hass, user: { is_admin: false } };
    await settle(fullCard);
    expect(fullRoot.querySelector('[data-action="edit-tariff"]')).toBeNull();

    // kc-scroll-to-run scrolls matching full run-card into view, and ignores mismatched tent
    const scrollSpy = vi.fn();
    fullCard.scrollIntoView = scrollSpy;
    dispatchScrollToRun("other_tent");
    expect(scrollSpy).not.toHaveBeenCalled();
    dispatchScrollToRun("run_tent_1");
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // Disconnecting removes the window event listener
    fullCard.remove();
    dispatchScrollToRun("run_tent_1");
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  it("journal-card dispatches mobile scroll-to-run jump and consumes photos/cameraId/tag/entryKey handoffs", async () => {
    const payload = makeJournalPayload({
      entry_id: "jr_tent_1",
      cameras: [
        {
          entity_id: "camera.top",
          label: "Top Cam",
          snapshot_count: 2,
          has_timelapse: false,
          timelapse_url: null,
        },
      ],
    });

    // 1) Photos + cameraId handoff
    requestJournalHandoff({ entryId: "jr_tent_1", tab: "photos", cameraId: "camera.top" });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const root = card.shadowRoot!;
    expect(root.querySelector('#jr-tab-photos[aria-selected="true"]')).not.toBeNull();
    expect(root.querySelector('[data-clear-camera-filter="true"]')).not.toBeNull();

    // Mobile quick-jump button stays hidden until a full run-card is registered for this growbox
    expect(root.querySelector('[data-jump-to-run="true"]')).toBeNull();

    const jumpedIds: Array<string | undefined> = [];
    const onJump = (ev: Event) => {
      jumpedIds.push((ev as CustomEvent<{ entryId?: string }>).detail?.entryId);
    };
    window.addEventListener(KC_SCROLL_TO_RUN_EVENT, onJump);
    const unregisterRunCard = registerFullRunCard("jr_tent_1");
    try {
      await settle(card);
      const jumpBtn = root.querySelector<HTMLButtonElement>('[data-jump-to-run="true"]');
      expect(jumpBtn).not.toBeNull();
      jumpBtn!.click();
      expect(jumpedIds).toEqual(["jr_tent_1"]);
    } finally {
      unregisterRunCard();
      window.removeEventListener(KC_SCROLL_TO_RUN_EVENT, onJump);
    }
    await settle(card);
    expect(root.querySelector('[data-jump-to-run="true"]')).toBeNull();

    // 2) Timeline entryKey + tag handoff highlights the target row
    requestJournalHandoff({ entryId: "jr_tent_1", tab: "all", entryKey: "abc" });
    const card2 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const root2 = card2.shadowRoot!;
    expect(root2.querySelector('#jr-tab-all[aria-selected="true"]')).not.toBeNull();
    expect(root2.querySelector('[data-entry-id="abc"]')?.classList.contains("is-highlighted")).toBe(
      true,
    );
  });

  it("curing-card honors custom planned_drying_days and queues lifecycle handoff on Finish drying CTA", async () => {
    const payload = makeCuringPayload({
      entry_id: "dry_entry",
      journal_path: "/kraut-control/dry-journal",
      drying: makeCuringDrying({
        drying_day: 6,
        planned_drying_days: 12,
        planned_drying_is_custom: true,
        equilibrium_ready: true,
        equilibrium_state: "ready",
        equilibrium_hours: 24,
        equilibrium_pct: 100,
      }),
    });
    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Drying Tent 60/60" },
      hass: createMockHass({ payload }).hass,
    });
    const root = card.shadowRoot!;
    expect(root.querySelector(".cur-day-ref")?.textContent?.trim()).toBe("Plan: 12 d");

    const openRunBtn = root.querySelector<HTMLButtonElement>('[data-open-run="true"]');
    expect(openRunBtn?.querySelector(".cur-next-chev")?.getAttribute("icon")).toBe(
      "mdi:chevron-right",
    );
    openRunBtn?.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/dry-journal");
    expect(consumeRunHandoff("dry_entry")).toEqual({
      entryId: "dry_entry",
      tab: "overview",
      scrollTo: "lifecycle",
    });
  });

  it("camera-card falls back to payload.journal_path and queues photos/all handoffs", async () => {
    const payload = makeCameraPayload({
      entry_id: "cam_entry",
      journal_path: "/kraut-control/cam-journal",
      cameras: [makeCameraItem({ entity_id: "camera.tent_top" })],
    });
    const { hass } = createMockHass({
      payload,
      states: {
        "camera.tent_top": { state: "idle", attributes: {} },
        "sensor.flower_tent_status": { state: "optimal", attributes: {} },
      },
    });
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent" },
      hass,
    });
    const root = card.shadowRoot!;

    // Action bar Journal button falls back to payload.journal_path and queues photos + cameraId
    const jrBtn = root.querySelector<HTMLButtonElement>('[data-action="open-journal"]');
    expect(jrBtn).not.toBeNull();
    expect(jrBtn?.querySelector(".cam-journal-chev")?.getAttribute("icon")).toBe(
      "mdi:chevron-right",
    );
    jrBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/cam-journal");
    expect(consumeJournalHandoff("cam_entry")).toEqual({
      entryId: "cam_entry",
      tab: "photos",
      cameraId: "camera.tent_top",
    });

    // Post-capture toast "Open journal" queues tab: "all"
    root.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')?.click();
    await settle(card);
    const toastLink = root.querySelector<HTMLButtonElement>('[data-toast-open-journal="true"]');
    expect(toastLink).not.toBeNull();
    toastLink!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/cam-journal");
    expect(consumeJournalHandoff("cam_entry")).toEqual({
      entryId: "cam_entry",
      tab: "all",
    });
  });

  it("phase-tip-card falls back to external chapter link only when field_guide_path is absent or null", async () => {
    const payload: PhaseTipPayload = makePhaseTipPayload({
      entry_id: "pt_entry",
      field_guide_path: "field-guide",
    });
    const card = await mountCard(KrautControlPhaseTipCard, {
      config: { growbox: "Flower Tent", field_guide_path: null },
      hass: createMockHass({ payload }).hass,
    });
    const root = card.shadowRoot!;
    expect(root.querySelector(".pt-guide-btn")).toBeNull();
    const extLink = root.querySelector<HTMLAnchorElement>("a.pt-chapter-link");
    expect(extLink).not.toBeNull();
    expect(extLink!.target).toBe("_blank");
  });

  it("field-guide-card defaults to last active growbox, consumes entryId/symptomId/calcKind, and queues Setup->Settings & AI->Journal handoffs", async () => {
    rememberActiveGrowbox("tent_b", "Tent Beta");

    const fgConfig: FieldGuideConfig = {
      language: "en",
      settings_view_path: "/kraut-control/settings",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        {
          entry_id: "tent_a",
          name: "Tent Alpha",
          phase: "early_veg",
          ai_task_entity: "ai_task.grow",
          journal_view_path: "/kraut-control/alpha-journal",
          entities: { status: "sensor.alpha_status" },
        },
        {
          entry_id: "tent_b",
          name: "Tent Beta",
          phase: "late_flower",
          ai_task_entity: "ai_task.grow",
          journal_view_path: "/kraut-control/beta-journal",
          last_ai_check: {
            entry_id: "ai_entry_99",
            timestamp_utc: "2026-06-15T10:00:00Z",
            run_day: 42,
            text: "Looks healthy",
          },
          entities: { status: "sensor.beta_status" },
        },
      ],
      setup_advisor: [
        { entry_id: "tent_a", growbox: "Tent Alpha", warmup_complete: true, capabilities: [] },
        { entry_id: "tent_b", growbox: "Tent Beta", warmup_complete: true, capabilities: [] },
      ],
    };

    const card = await mountCard(KrautControlFieldGuideCard, {
      config: fgConfig,
      hass: createMockHass({ user: { is_admin: true } }).hass,
    });
    await waitForTabReady(card);
    const root = card.shadowRoot!;

    // Defaulted to Tent Beta from readLastActiveGrowbox()
    expect(root.querySelector<HTMLSelectElement>("#sel-tent")?.value).toBe("1");

    // Switch to AI Check tab and click Open journal -> queues entryKey: ai_entry_99
    root.querySelector<HTMLButtonElement>("#tab-ai_check")?.click();
    await waitForTabReady(card);
    const aiOpenJournalBtn = root.querySelector<HTMLButtonElement>("[data-ai-open-journal]");
    expect(aiOpenJournalBtn?.querySelector(".kc-drill-icon")?.getAttribute("icon")).toBe(
      "mdi:chevron-right",
    );
    aiOpenJournalBtn?.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/beta-journal");
    expect(consumeJournalHandoff("tent_b")).toEqual({
      entryId: "tent_b",
      tab: "all",
      entryKey: "ai_entry_99",
    });

    // Switch to Setup tab, open Settings Finder, type query, click Open Settings Hub -> queues scopeId + query
    root.querySelector<HTMLButtonElement>("#tab-setup")?.click();
    await waitForTabReady(card);
    root.querySelector<HTMLElement>(".setup-where-summary")?.click();
    await settle(card);
    const finderInput = root.querySelector<HTMLInputElement>("#in-where-search");
    expect(finderInput).not.toBeNull();
    finderInput!.value = "quiet";
    finderInput!.dispatchEvent(new Event("input", { bubbles: true }));
    await settle(card);
    root.querySelector<HTMLButtonElement>("[data-where-open-hub]")?.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "tent_b",
      query: "quiet",
    });

    // Deep-link with entryId + symptomId switches both tent and selected Diagnostics symptom
    requestFieldGuideDeepLink({
      tab: "diagnostics",
      entryId: "tent_a",
      symptomId: "botrytis",
    });
    const diagCard = await mountCard(KrautControlFieldGuideCard, {
      config: fgConfig,
      hass: createMockHass({ user: { is_admin: true } }).hass,
    });
    await waitForTabReady(diagCard);
    const diagRoot = diagCard.shadowRoot!;
    expect(diagRoot.querySelector<HTMLSelectElement>("#sel-tent")?.value).toBe("0");
    expect(diagRoot.querySelector('#tab-diagnostics[aria-selected="true"]')).not.toBeNull();
    const botrytisBtn = diagRoot.querySelector<HTMLButtonElement>(
      'button[data-symptom="botrytis"]',
    );
    expect(botrytisBtn).not.toBeNull();
    expect(botrytisBtn!.getAttribute("aria-pressed")).toBe("true");
    expect(botrytisBtn!.classList.contains("active")).toBe(true);

    // Deep-link with entryId + calcKind switches both tent and active VPD calculator sub-tab
    requestFieldGuideDeepLink({
      tab: "calculators",
      entryId: "tent_a",
      calcKind: "vpd",
    });
    const calcCard = await mountCard(KrautControlFieldGuideCard, {
      config: fgConfig,
      hass: createMockHass({ user: { is_admin: true } }).hass,
    });
    await waitForTabReady(calcCard);
    const calcRoot = calcCard.shadowRoot!;
    expect(calcRoot.querySelector<HTMLSelectElement>("#sel-tent")?.value).toBe("0");
    expect(calcRoot.querySelector('#tab-calculators[aria-selected="true"]')).not.toBeNull();
    const vpdSubTab = calcRoot.querySelector<HTMLButtonElement>('button[data-calc="vpd"]');
    expect(vpdSubTab).not.toBeNull();
    expect(vpdSubTab!.getAttribute("aria-pressed")).toBe("true");
    expect(vpdSubTab!.classList.contains("is-active")).toBe(true);
    expect(calcRoot.querySelector('[data-calc-panel="vpd"]')).not.toBeNull();
  });

  it("settings-card consumes handoffs, persists view state, falls back to active growbox, and renders operational return links", async () => {
    const sharedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      room_key: "basement",
      shared_tents: ["Tent Alpha", "Tent Beta"],
      rows: [
        makeSettingsRow({
          id: "lr:dehum",
          key: "lung_room_max_rh",
          group: "lung_room",
          label: "Lung room max RH",
        }),
      ],
    });

    const catalog = makeSettingsCatalogPayload({
      lung_rooms_path: "/kraut-control/lung-rooms",
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "entry_alpha",
          name: "Tent Alpha",
          view_path: "/kraut-control/tent-alpha",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "entry_alpha:max_exhaust_speed",
                  key: "max_exhaust_speed",
                  group: "exhaust",
                  label: "Max exhaust",
                  is_active_limit: true,
                }),
              ],
            }),
            sharedLrGroup,
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "entry_beta",
          name: "Tent Beta",
          view_path: "/kraut-control/tent-beta",
          groups: [
            makeSettingsGroup({
              key: "auxiliary_safety",
              title: "Energy & Safety",
              rows: [
                makeSettingsRow({
                  id: "entry_beta:electricity_price_per_kwh",
                  key: "electricity_price_per_kwh",
                  group: "auxiliary_safety",
                  label: "Electricity tariff",
                  is_expert: true,
                }),
              ],
            }),
            sharedLrGroup,
          ],
        }),
      ],
    });

    // 1) Row handoff jumps to Tent Beta, reveals hidden expert row, highlights it, and shows Open Tent Beta button
    requestSettingsHandoff({
      scopeId: "entry_beta",
      groupKey: "auxiliary_safety",
      rowKey: "electricity_price_per_kwh",
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    const root = card.shadowRoot!;
    expect(root.querySelector<HTMLSelectElement>("[data-scope-select]")?.value).toBe("entry_beta");
    const highlightedRow = root.querySelector('[data-row-key="electricity_price_per_kwh"]');
    expect(highlightedRow).not.toBeNull();
    expect(highlightedRow!.classList.contains("is-highlighted")).toBe(true);
    const openTentBtn = root.querySelector<HTMLButtonElement>('[data-open-operational="growbox"]');
    expect(openTentBtn).not.toBeNull();
    openTentBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/tent-beta");

    // 2) Remount without new handoff restores persisted view state (Tent Beta + expert enabled)
    const card2 = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(card2.shadowRoot!.querySelector<HTMLSelectElement>("[data-scope-select]")?.value).toBe(
      "entry_beta",
    );
    expect(
      card2.shadowRoot!.querySelector("[data-expert-toggle]")?.getAttribute("aria-pressed"),
    ).toBe("true");

    // 3) Shared lung_room handoff switches to shared lung room scope and shows Open Lung Rooms button
    requestSettingsHandoff({ scopeId: "entry_alpha", groupKey: "lung_room" });
    const card3 = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    const openLrBtn = card3.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-open-operational="lung_rooms"]',
    );
    expect(openLrBtn).not.toBeNull();
    openLrBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/lung-rooms");

    // 4) Fresh session without saved view state falls back to readLastActiveGrowbox()
    window.sessionStorage.clear();
    rememberActiveGrowbox("entry_beta", "Tent Beta");
    const card4 = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(card4.shadowRoot!.querySelector<HTMLSelectElement>("[data-scope-select]")?.value).toBe(
      "entry_beta",
    );
  });

  it("actuators-card wires option-backed limit->settings, at-capacity->setup guide, and admin-only Settings footer", async () => {
    const payload = makeActuatorsPayload({
      entry_id: "act_tent_1",
      growbox: "Alpha Tent",
      settings_path: "/kraut-control/settings",
      field_guide_path: "/kraut-control/field-guide",
      devices: [
        makeActuatorDevice({
          actuator_id: "light.grow",
          name: "Grow Light",
          role: "grow_light",
          limit: {
            kind: "light_min_dim",
            unconstrained_pct: 5,
            applied_pct: 10,
            setting_entity_id: null,
          },
          capacity_state: "at_capacity",
        }),
      ],
    });

    const mock = createMockHass({ user: { is_admin: true }, payload });
    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Alpha Tent", language: "en" },
      hass: mock.hass,
    });
    const root = card.shadowRoot!;

    // Option-backed limit button navigates to Settings limits view
    const limBtn = root.querySelector<HTMLButtonElement>('[data-limit-settings="true"]');
    expect(limBtn).not.toBeNull();
    limBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "act_tent_1", openLimits: true });

    // At-capacity button navigates to Field Guide Setup tab
    const capBtn = root.querySelector<HTMLButtonElement>('[data-capacity-guide="true"]');
    expect(capBtn).not.toBeNull();
    capBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/field-guide");
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "setup", entryId: "act_tent_1" });

    // Admin-only Settings footer button queues tent scope
    const settingsBtn = root.querySelector<HTMLButtonElement>('[data-action="open-settings"]');
    expect(settingsBtn).not.toBeNull();
    settingsBtn!.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "act_tent_1" });

    // Non-admin hides both option-backed settings button and Settings footer
    card.hass = { ...mock.hass, user: { is_admin: false } };
    await settle(card);
    expect(root.querySelector('[data-limit-settings="true"]')).toBeNull();
    expect(root.querySelector('[data-action="open-settings"]')).toBeNull();

    // Lung room scope footer queues groupKey: "lung_room"
    const lrCard = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Alpha Tent", scope: "lung_room", language: "en" },
      hass: mock.hass,
    });
    lrCard.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "act_tent_1", groupKey: "lung_room" });
  });
});
