import { beforeEach, describe, expect, it, vi } from "vitest";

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
  FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
  HANDOFF_TTL_MS,
  JOURNAL_HANDOFF_STORAGE_KEY,
  KC_SCROLL_TO_RUN_EVENT,
  RUN_HANDOFF_STORAGE_KEY,
  readLastActiveGrowbox,
  registerFullRunCard,
  rememberActiveGrowbox,
  requestFieldGuideDeepLink,
  requestJournalHandoff,
  requestRunHandoff,
  requestSettingsHandoff,
  SETTINGS_HANDOFF_STORAGE_KEY,
} from "../src/shared/nav_handoff.ts";
import type { FieldGuideConfig, PhaseTipPayload, SettingsCatalogPayload } from "../src/types.ts";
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

function requireShadowRoot(el: Element): ShadowRoot {
  const root = el.shadowRoot;
  if (!root) {
    throw new Error(`Expected shadowRoot on <${el.tagName.toLowerCase()}>`);
  }
  return root;
}

function requireEl<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) {
    throw new Error(`Expected element matching "${selector}"`);
  }
  return el;
}

function makeFieldGuideConfig(language: "en" | "de" = "en"): FieldGuideConfig {
  return {
    language,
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
          content: "Looks healthy",
        },
        entities: { status: "sensor.beta_status" },
      },
    ],
    setup_advisor: [
      { entry_id: "tent_a", growbox: "Tent Alpha", warmup_complete: true, capabilities: [] },
      { entry_id: "tent_b", growbox: "Tent Beta", warmup_complete: true, capabilities: [] },
    ],
  };
}

function makeSharedSettingsCatalog(language: "en" | "de" = "en"): SettingsCatalogPayload {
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

  return makeSettingsCatalogPayload({
    language,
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
}

describe("Cross-tab handoffs, AKF alignment, and admin gating", () => {
  const pushedPaths: string[] = [];

  beforeEach(() => {
    pushedPaths.length = 0;
    vi.spyOn(window.history, "pushState").mockImplementation((_data, _unused, url) => {
      pushedPaths.push(String(url));
    });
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
    const root = requireShadowRoot(card);

    // Active growbox remembered from telemetry
    expect(readLastActiveGrowbox()).toEqual({ entryId: "tent_alpha", growbox: "Alpha Tent" });

    // Deduplicated to a single AKF alert even when both telemetry & entity alert exist
    const akfAlerts = root.querySelectorAll<HTMLButtonElement>(
      'button[data-alert-kind="carbon_filter_replace"]',
    );
    expect(akfAlerts).toHaveLength(1);
    requireEl<HTMLButtonElement>(root, 'button[data-alert-kind="carbon_filter_replace"]').click();
    expect(pushedPaths).toEqual(["/kraut-control/alpha-journal"]);
    expect(consumeRunHandoff("tent_alpha")).toEqual({
      entryId: "tent_alpha",
      tab: "overview",
      scrollTo: "akf",
    });

    // Admin user gets clickable "Limited by your settings" button -> openLimits handoff
    const limBtn = requireEl<HTMLButtonElement>(root, '[data-limited-settings="info"] button');
    limBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "tent_alpha",
      openLimits: true,
    });

    // Paused devices chip navigates to devices_path
    const pausedBtn = requireEl<HTMLButtonElement>(root, '[data-paused-count="1"] button');
    pausedBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/alpha-devices");

    // Action hint link navigates to journal + queues AKF handoff while preserving Snooze/Dismiss
    const hintLink = requireEl<HTMLButtonElement>(
      root,
      '[data-action-hint="check_filter"] button[data-action="navigate-hint"]',
    );
    expect(
      root.querySelector('[data-action-hint="check_filter"] [data-action="snooze-hint"]'),
    ).not.toBeNull();
    hintLink.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/alpha-journal");
    expect(consumeRunHandoff("tent_alpha")).toEqual({
      entryId: "tent_alpha",
      tab: "overview",
      scrollTo: "akf",
    });

    // Non-admin user receives read-only <span> for "Limited by your settings"
    card.hass = { ...hass, user: { is_admin: false } };
    await settle(card);
    expect(root.querySelector('[data-limited-settings="info"] button')).toBeNull();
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
    const root = requireShadowRoot(card);

    requireEl<HTMLButtonElement>(root, ".ov-alert-main").click();
    expect(pushedPaths).toEqual(["/kraut-control/ov-journal"]);
    expect(consumeRunHandoff("ov_entry")).toEqual({
      entryId: "ov_entry",
      tab: "overview",
      scrollTo: "akf",
    });

    const limBtn = requireEl<HTMLButtonElement>(root, '[data-limited-settings="info"] button');
    limBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "ov_entry", openLimits: true });

    // Non-admin sees read-only chip
    card.hass = { ...hass, user: { is_admin: false } };
    await settle(card);
    expect(root.querySelector('[data-limited-settings="info"] button')).toBeNull();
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
    const compactRoot = requireShadowRoot(compactCard);
    expect(requireEl(compactRoot, '[data-compact-journal-counts="true"]').textContent?.trim()).toBe(
      "29 entries · 5 photos",
    );
    const akfBtn = requireEl<HTMLButtonElement>(compactRoot, 'button[data-compact-akf="true"]');
    expect(akfBtn.querySelector(".run-akf-fill.is-warn")).not.toBeNull();
    expect(akfBtn.querySelector(".run-status-icon.is-warn")).not.toBeNull();
    akfBtn.click();
    expect(pushedPaths).toEqual(["/kraut-control/run-journal"]);
    expect(consumeRunHandoff("run_tent_1")).toEqual({
      entryId: "run_tent_1",
      tab: "overview",
      scrollTo: "akf",
    });

    // Full mode: consumes handoff (switches to energy tab and scrolls section), handles kc-scroll-to-run, and renders admin-only tariff button
    const protoScrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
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
    const fullRoot = requireShadowRoot(fullCard);
    expect(fullRoot.querySelector('#run-tab-energy[aria-selected="true"]')).not.toBeNull();
    const energySection = requireEl(fullRoot, '[data-run-section="energy"]');
    expect(protoScrollSpy.mock.instances.includes(energySection)).toBe(true);
    protoScrollSpy.mockRestore();

    const tariffBtn = requireEl<HTMLButtonElement>(fullRoot, '[data-action="edit-tariff"]');
    tariffBtn.click();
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
    const root = requireShadowRoot(card);
    expect(root.querySelector('#jr-tab-photos[aria-selected="true"]')).not.toBeNull();
    expect(root.querySelector('[data-clear-camera-filter="true"]')).not.toBeNull();

    // Mobile quick-jump button stays hidden until a full run-card is registered for this growbox
    expect(root.querySelector('[data-jump-to-run="true"]')).toBeNull();

    const jumpedIds: Array<string | undefined> = [];
    const onJump = (ev: Event) => {
      if (ev instanceof CustomEvent) {
        const detail: unknown = ev.detail;
        const entryId =
          detail !== null &&
          typeof detail === "object" &&
          "entryId" in detail &&
          typeof detail.entryId === "string"
            ? detail.entryId
            : undefined;
        jumpedIds.push(entryId);
      }
    };
    window.addEventListener(KC_SCROLL_TO_RUN_EVENT, onJump);
    const unregisterRunCard = registerFullRunCard("jr_tent_1");
    try {
      await settle(card);
      const jumpBtn = requireEl<HTMLButtonElement>(root, '[data-jump-to-run="true"]');
      jumpBtn.click();
      expect(jumpedIds).toEqual(["jr_tent_1"]);
    } finally {
      unregisterRunCard();
      window.removeEventListener(KC_SCROLL_TO_RUN_EVENT, onJump);
    }
    await settle(card);
    expect(root.querySelector('[data-jump-to-run="true"]')).toBeNull();

    // 2) Timeline tag + entryKey handoff filters by tag and highlights the matching row
    requestJournalHandoff({ entryId: "jr_tent_1", tab: "all", tag: "training", entryKey: "abc" });
    const card2 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const root2 = requireShadowRoot(card2);
    expect(root2.querySelector('#jr-tab-all[aria-selected="true"]')).not.toBeNull();
    expect(root2.querySelector('[data-clear-tag-filter="true"]')).not.toBeNull();
    expect(requireEl(root2, '[data-entry-id="abc"]').classList.contains("is-highlighted")).toBe(
      true,
    );
    expect(root2.querySelector('[data-entry-id="snap-0"]')).toBeNull();

    // 3) Conflicting tag + entryKey clears blocking filter so the target entry remains reachable
    requestJournalHandoff({ entryId: "jr_tent_1", tab: "all", tag: "snapshot", entryKey: "abc" });
    const card3 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const root3 = requireShadowRoot(card3);
    expect(root3.querySelector('[data-clear-tag-filter="true"]')).toBeNull();
    expect(requireEl(root3, '[data-entry-id="abc"]').classList.contains("is-highlighted")).toBe(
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
    const root = requireShadowRoot(card);
    expect(requireEl(root, ".cur-day-ref").textContent?.trim()).toBe("Plan: 12 d");

    const openRunBtn = requireEl<HTMLButtonElement>(root, '[data-open-run="true"]');
    expect(requireEl(openRunBtn, ".cur-next-chev").getAttribute("icon")).toBe("mdi:chevron-right");
    openRunBtn.click();
    expect(pushedPaths).toEqual(["/kraut-control/dry-journal"]);
    expect(consumeRunHandoff("dry_entry")).toEqual({
      entryId: "dry_entry",
      tab: "overview",
      scrollTo: "lifecycle",
    });
  });

  it("camera-card falls back to payload.journal_path and queues photos/all/diagnostics handoffs", async () => {
    const payload = makeCameraPayload({
      entry_id: "cam_entry",
      growbox: "Flower Tent",
      journal_path: "/kraut-control/cam-journal",
      field_guide_path: "/kraut-control/field-guide",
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
    const root = requireShadowRoot(card);

    // Action bar Journal button falls back to payload.journal_path and queues photos + cameraId
    const jrBtn = requireEl<HTMLButtonElement>(root, '[data-action="open-journal"]');
    expect(requireEl(jrBtn, ".cam-journal-chev").getAttribute("icon")).toBe("mdi:chevron-right");
    jrBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/cam-journal");
    expect(consumeJournalHandoff("cam_entry")).toEqual({
      entryId: "cam_entry",
      tab: "photos",
      cameraId: "camera.tent_top",
    });

    // Diagnostics link queues Field Guide deep-link scoped to this growbox
    requireEl<HTMLButtonElement>(root, '[data-action="open-diagnostics"]').click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/field-guide");
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "diagnostics",
      entryId: "cam_entry",
      growbox: "Flower Tent",
    });

    // Post-capture toast "Open journal" queues tab: "all"
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').click();
    await settle(card);
    const toastLink = requireEl<HTMLButtonElement>(root, '[data-toast-open-journal="true"]');
    toastLink.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/cam-journal");
    expect(consumeJournalHandoff("cam_entry")).toEqual({
      entryId: "cam_entry",
      tab: "all",
    });
  });

  it("phase-tip-card queues Field Guide deep-links when configured and falls back to external chapter link only when field_guide_path is null", async () => {
    const payload: PhaseTipPayload = makePhaseTipPayload({
      entry_id: "pt_entry",
      growbox: "Flower Tent",
      field_guide_path: "/kraut-control/field-guide",
    });

    // 1) Active field_guide_path from payload renders in-app targets + chapter buttons (no external <a>)
    const inAppCard = await mountCard(KrautControlPhaseTipCard, {
      config: { growbox: "Flower Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const inAppRoot = requireShadowRoot(inAppCard);
    expect(inAppRoot.querySelector("a.pt-chapter-link")).toBeNull();

    requireEl<HTMLButtonElement>(inAppRoot, ".pt-guide-btn").click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/field-guide");
    expect(readLastActiveGrowbox()).toEqual({ entryId: "pt_entry", growbox: "Flower Tent" });
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "targets",
      entryId: "pt_entry",
      growbox: "Flower Tent",
    });

    requireEl<HTMLButtonElement>(inAppRoot, 'button[data-action="open-handbook-chapter"]').click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/field-guide");
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "02",
      entryId: "pt_entry",
      growbox: "Flower Tent",
    });

    // 2) Explicit field_guide_path: null falls back to external chapter link and hides Field Guide button
    const extCard = await mountCard(KrautControlPhaseTipCard, {
      config: { growbox: "Flower Tent", field_guide_path: null },
      hass: createMockHass({ payload }).hass,
    });
    const extRoot = requireShadowRoot(extCard);
    expect(extRoot.querySelector(".pt-guide-btn")).toBeNull();
    const extLink = requireEl<HTMLAnchorElement>(extRoot, "a.pt-chapter-link");
    expect(extLink.target).toBe("_blank");
    expect(extLink.rel).toBe("noopener noreferrer");
  });

  it("field-guide-card defaults to last active growbox, consumes entryId/symptomId/calcKind, and queues Setup->Settings & AI->Journal handoffs", async () => {
    rememberActiveGrowbox("tent_b", "Tent Beta");

    const fgConfig = makeFieldGuideConfig("en");

    const card = await mountCard(KrautControlFieldGuideCard, {
      config: fgConfig,
      hass: createMockHass({ user: { is_admin: true } }).hass,
    });
    await waitForTabReady(card, { tab: "diagnostics" });
    const root = requireShadowRoot(card);

    // Defaulted to Tent Beta from readLastActiveGrowbox()
    expect(requireEl<HTMLSelectElement>(root, "#sel-tent").value).toBe("1");

    // Switch to AI Check tab and click Open journal -> queues entryKey: ai_entry_99
    requireEl<HTMLButtonElement>(root, "#tab-ai_check").click();
    await waitForTabReady(card, { tab: "ai_check" });
    const aiOpenJournalBtn = requireEl<HTMLButtonElement>(root, "[data-ai-open-journal]");
    expect(requireEl(aiOpenJournalBtn, ".kc-drill-icon").getAttribute("icon")).toBe(
      "mdi:chevron-right",
    );
    aiOpenJournalBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/beta-journal");
    expect(consumeJournalHandoff("tent_b")).toEqual({
      entryId: "tent_b",
      tab: "all",
      entryKey: "ai_entry_99",
    });

    // Switch to Setup tab and click Open Settings Hub -> queues scopeId for active tent
    requireEl<HTMLButtonElement>(root, "#tab-setup").click();
    await waitForTabReady(card, { tab: "setup" });
    requireEl<HTMLButtonElement>(root, "[data-open-settings-hub]").click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "tent_b",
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
    await waitForTabReady(diagCard, { tab: "diagnostics" });
    const diagRoot = requireShadowRoot(diagCard);
    expect(requireEl<HTMLSelectElement>(diagRoot, "#sel-tent").value).toBe("0");
    expect(diagRoot.querySelector('#tab-diagnostics[aria-selected="true"]')).not.toBeNull();
    const botrytisBtn = requireEl<HTMLButtonElement>(diagRoot, 'button[data-symptom="botrytis"]');
    expect(botrytisBtn.getAttribute("aria-pressed")).toBe("true");
    expect(botrytisBtn.classList.contains("active")).toBe(true);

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
    await waitForTabReady(calcCard, { tab: "calculators" });
    const calcRoot = requireShadowRoot(calcCard);
    expect(requireEl<HTMLSelectElement>(calcRoot, "#sel-tent").value).toBe("0");
    expect(calcRoot.querySelector('#tab-calculators[aria-selected="true"]')).not.toBeNull();
    const vpdSubTab = requireEl<HTMLButtonElement>(calcRoot, 'button[data-calc="vpd"]');
    expect(vpdSubTab.getAttribute("aria-pressed")).toBe("true");
    expect(vpdSubTab.classList.contains("is-active")).toBe(true);
    expect(calcRoot.querySelector('[data-calc-panel="vpd"]')).not.toBeNull();
  });

  it("settings-card consumes row/limits/query/lung_room handoffs, persists view state, falls back to active growbox, and renders operational return links", async () => {
    const catalog = makeSharedSettingsCatalog("en");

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
    const root = requireShadowRoot(card);
    expect(requireEl<HTMLSelectElement>(root, "[data-scope-select]").value).toBe("entry_beta");
    const highlightedRow = requireEl(root, '[data-row-key="electricity_price_per_kwh"]');
    expect(highlightedRow.classList.contains("is-highlighted")).toBe(true);
    const openTentBtn = requireEl<HTMLButtonElement>(root, '[data-open-operational="growbox"]');
    openTentBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/tent-beta");

    // 2) Remount without new handoff restores persisted view state (Tent Beta + expert enabled)
    const card2 = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    const root2 = requireShadowRoot(card2);
    expect(requireEl<HTMLSelectElement>(root2, "[data-scope-select]").value).toBe("entry_beta");
    expect(requireEl(root2, "[data-expert-toggle]").getAttribute("aria-pressed")).toBe("true");

    // 3) openLimits handoff switches to Tent Alpha active limits view and clears search query
    requestSettingsHandoff({ scopeId: "entry_alpha", openLimits: true, query: "ignored" });
    const limitsCard = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    const limitsRoot = requireShadowRoot(limitsCard);
    expect(requireEl<HTMLSelectElement>(limitsRoot, "[data-scope-select]").value).toBe(
      "entry_alpha",
    );
    expect(
      limitsRoot.querySelector('[data-nav-tab="limits"][aria-selected="true"]'),
    ).not.toBeNull();
    expect(limitsRoot.querySelector('[data-smart-view="limits"]')).not.toBeNull();
    expect(requireEl<HTMLInputElement>(limitsRoot, "[data-settings-search]").value).toBe("");

    // 4) Query handoff populates the search box and renders matching search results
    requestSettingsHandoff({ scopeId: "entry_alpha", query: "exhaust" });
    const queryCard = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    const queryRoot = requireShadowRoot(queryCard);
    expect(requireEl<HTMLInputElement>(queryRoot, "[data-settings-search]").value).toBe("exhaust");
    expect(queryRoot.querySelector("[data-search-results]")).not.toBeNull();
    expect(queryRoot.querySelector('[data-row-key="max_exhaust_speed"]')).not.toBeNull();

    // 5) Shared lung_room handoff switches to shared lung room scope and shows Open Lung Rooms button
    requestSettingsHandoff({ scopeId: "entry_alpha", groupKey: "lung_room" });
    const card3 = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    const openLrBtn = requireEl<HTMLButtonElement>(
      requireShadowRoot(card3),
      '[data-open-operational="lung_rooms"]',
    );
    openLrBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/lung-rooms");

    // 6) Fresh session without saved view state falls back to readLastActiveGrowbox()
    window.sessionStorage.clear();
    rememberActiveGrowbox("entry_beta", "Tent Beta");
    const card4 = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(
      requireEl<HTMLSelectElement>(requireShadowRoot(card4), "[data-scope-select]").value,
    ).toBe("entry_beta");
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
    const root = requireShadowRoot(card);

    // Option-backed limit button navigates to Settings limits view
    const limBtn = requireEl<HTMLButtonElement>(root, '[data-limit-settings="true"]');
    limBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "act_tent_1", openLimits: true });

    // At-capacity button navigates to Field Guide Setup tab
    const capBtn = requireEl<HTMLButtonElement>(root, '[data-capacity-guide="true"]');
    capBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/field-guide");
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "setup", entryId: "act_tent_1" });

    // Admin-only Settings footer button queues tent scope
    const settingsBtn = requireEl<HTMLButtonElement>(root, '[data-action="open-settings"]');
    settingsBtn.click();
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
    requireEl<HTMLButtonElement>(
      requireShadowRoot(lrCard),
      '[data-action="open-settings"]',
    ).click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "act_tent_1", groupKey: "lung_room" });
  });

  it("ignores expired handoffs past the 30s TTL across run, journal, settings, and field-guide cards", async () => {
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    requestRunHandoff({ entryId: "ttl_tent", tab: "energy", scrollTo: "energy" });
    requestJournalHandoff({ entryId: "ttl_tent", tab: "photos", tag: "training" });
    requestSettingsHandoff({ scopeId: "entry_beta", openLimits: true });
    requestFieldGuideDeepLink({ tab: "calculators", entryId: "tent_b", calcKind: "vpd" });

    // Advance past the one-shot handoff TTL before mounting any destination card
    nowMs += HANDOFF_TTL_MS + 1;

    const runCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1" },
      hass: createMockHass({
        payload: makeRunPayload({
          entry_id: "ttl_tent",
          energy: makeRunEnergy({ tariff_per_kwh: 0.32 }),
        }),
      }).hass,
    });
    expect(
      requireShadowRoot(runCard).querySelector('#run-tab-overview[aria-selected="true"]'),
    ).not.toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

    const journalCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({
        payload: makeJournalPayload({ entry_id: "ttl_tent" }),
      }).hass,
    });
    const journalRoot = requireShadowRoot(journalCard);
    expect(journalRoot.querySelector('#jr-tab-all[aria-selected="true"]')).not.toBeNull();
    expect(journalRoot.querySelector('[data-clear-tag-filter="true"]')).toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();

    const settingsCard = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: makeSharedSettingsCatalog("en"),
      }).hass,
    });
    const settingsRoot = requireShadowRoot(settingsCard);
    expect(requireEl<HTMLSelectElement>(settingsRoot, "[data-scope-select]").value).toBe(
      "entry_alpha",
    );
    expect(settingsRoot.querySelector('[data-smart-view="limits"]')).toBeNull();
    expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();

    const fgCard = await mountCard(KrautControlFieldGuideCard, {
      config: makeFieldGuideConfig("en"),
      hass: createMockHass({ user: { is_admin: true } }).hass,
    });
    await waitForTabReady(fgCard, { tab: "diagnostics" });
    const fgRoot = requireShadowRoot(fgCard);
    expect(fgRoot.querySelector('#tab-diagnostics[aria-selected="true"]')).not.toBeNull();
    expect(requireEl<HTMLSelectElement>(fgRoot, "#sel-tent").value).toBe("0");
    expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();
  });

  it("handles corrupted/invalid handoff payloads gracefully and isolates targeted handoffs across growboxes and compact cards", async () => {
    // 1) Corrupted JSON and invalid enum payloads fall back to defaults and clean up storage
    window.sessionStorage.setItem(RUN_HANDOFF_STORAGE_KEY, "{not-json");
    window.sessionStorage.setItem(
      JOURNAL_HANDOFF_STORAGE_KEY,
      JSON.stringify({ _ts: Date.now(), tab: "invalid_tab" }),
    );
    window.sessionStorage.setItem(
      SETTINGS_HANDOFF_STORAGE_KEY,
      JSON.stringify({ _ts: Date.now(), scopeId: "nonexistent_scope", groupKey: "unknown" }),
    );
    window.sessionStorage.setItem(
      FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
      JSON.stringify({
        _ts: Date.now(),
        tab: "calculators",
        entryId: "unknown_tent",
        calcKind: "not_a_calc",
      }),
    );

    const badRunCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1" },
      hass: createMockHass({ payload: makeRunPayload({ entry_id: "tent_a" }) }).hass,
    });
    expect(
      requireShadowRoot(badRunCard).querySelector('#run-tab-overview[aria-selected="true"]'),
    ).not.toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

    const badJournalCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: makeJournalPayload({ entry_id: "tent_a" }) }).hass,
    });
    expect(
      requireShadowRoot(badJournalCard).querySelector('#jr-tab-all[aria-selected="true"]'),
    ).not.toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();

    const badSettingsCard = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: makeSharedSettingsCatalog("en"),
      }).hass,
    });
    expect(
      requireEl<HTMLSelectElement>(requireShadowRoot(badSettingsCard), "[data-scope-select]").value,
    ).toBe("entry_alpha");
    expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();

    const badFgCard = await mountCard(KrautControlFieldGuideCard, {
      config: makeFieldGuideConfig("en"),
      hass: createMockHass({ user: { is_admin: true } }).hass,
    });
    await waitForTabReady(badFgCard, { tab: "calculators" });
    const badFgRoot = requireShadowRoot(badFgCard);
    expect(badFgRoot.querySelector('#tab-calculators[aria-selected="true"]')).not.toBeNull();
    expect(requireEl<HTMLSelectElement>(badFgRoot, "#sel-tent").value).toBe("0");
    expect(badFgRoot.querySelector('[data-calc-panel="dli"]')).not.toBeNull();
    expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();

    // 2) Targeted run handoff is preserved by compact run-card and other growbox, then consumed by matching full run-card
    requestRunHandoff({ entryId: "tent_alpha", tab: "energy", scrollTo: "energy" });
    const energyPayloadAlpha = makeRunPayload({
      entry_id: "tent_alpha",
      energy: makeRunEnergy({ tariff_per_kwh: 0.3 }),
    });
    const energyPayloadBeta = makeRunPayload({
      entry_id: "tent_beta",
      energy: makeRunEnergy({ tariff_per_kwh: 0.3 }),
    });

    await mountCard(KrautControlRunCard, {
      config: { growbox: "Alpha Tent", compact: true },
      hass: createMockHass({ payload: energyPayloadAlpha }).hass,
    });
    const otherRunCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Beta Tent" },
      hass: createMockHass({ payload: energyPayloadBeta }).hass,
    });
    expect(
      requireShadowRoot(otherRunCard).querySelector('#run-tab-overview[aria-selected="true"]'),
    ).not.toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).not.toBeNull();

    const targetRunCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Alpha Tent" },
      hass: createMockHass({ payload: energyPayloadAlpha }).hass,
    });
    expect(
      requireShadowRoot(targetRunCard).querySelector('#run-tab-energy[aria-selected="true"]'),
    ).not.toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

    // 3) Targeted journal handoff is preserved by mismatched growbox, then consumed by matching growbox
    requestJournalHandoff({ entryId: "tent_alpha", tab: "photos" });
    const otherJournalCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Beta Tent" },
      hass: createMockHass({ payload: makeJournalPayload({ entry_id: "tent_beta" }) }).hass,
    });
    expect(
      requireShadowRoot(otherJournalCard).querySelector('#jr-tab-all[aria-selected="true"]'),
    ).not.toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).not.toBeNull();

    const targetJournalCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Alpha Tent" },
      hass: createMockHass({ payload: makeJournalPayload({ entry_id: "tent_alpha" }) }).hass,
    });
    expect(
      requireShadowRoot(targetJournalCard).querySelector('#jr-tab-photos[aria-selected="true"]'),
    ).not.toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();
  });

  it("renders German (DE) handoff UI labels cleanly across run, curing, settings, and field-guide cards", async () => {
    // 1) Compact run-card journal counts in DE
    const runCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Blütezelt 1", compact: true, language: "de" },
      hass: createMockHass({
        language: "de",
        payload: makeRunPayload({
          language: "de",
          entry_id: "de_tent",
          journal_entry_count: 29,
          journal_photo_count: 5,
        }),
      }).hass,
    });
    expect(
      requireEl(
        requireShadowRoot(runCard),
        '[data-compact-journal-counts="true"]',
      ).textContent?.trim(),
    ).toBe("29 Einträge · 5 Fotos");

    // 2) Curing-card planned drying days in DE
    const curingCard = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Trockenzelt", language: "de" },
      hass: createMockHass({
        language: "de",
        payload: makeCuringPayload({
          language: "de",
          entry_id: "de_dry",
          drying: makeCuringDrying({
            drying_day: 6,
            planned_drying_days: 12,
            planned_drying_is_custom: true,
          }),
        }),
      }).hass,
    });
    expect(requireEl(requireShadowRoot(curingCard), ".cur-day-ref").textContent?.trim()).toBe(
      "Plan: 12\u00a0T.",
    );

    // 3) Settings-card openLimits + operational return button in DE
    requestSettingsHandoff({ scopeId: "entry_alpha", openLimits: true });
    const settingsCard = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "de" },
      hass: createMockHass({
        language: "de",
        user: { is_admin: true },
        payload: makeSharedSettingsCatalog("de"),
      }).hass,
    });
    const settingsRoot = requireShadowRoot(settingsCard);
    expect(
      requireEl(settingsRoot, '[data-nav-tab="limits"][aria-selected="true"]').textContent,
    ).toContain("Aktiv begrenzt");
    expect(
      requireEl(settingsRoot, '[data-open-operational="growbox"]').textContent?.trim(),
    ).toContain("Tent Alpha öffnen");

    // 4) Field Guide deep-link in DE switches tent and calculator sub-tab
    requestFieldGuideDeepLink({ tab: "calculators", entryId: "tent_b", calcKind: "vpd" });
    const fgCard = await mountCard(KrautControlFieldGuideCard, {
      config: makeFieldGuideConfig("de"),
      hass: createMockHass({ language: "de", user: { is_admin: true } }).hass,
    });
    await waitForTabReady(fgCard, { tab: "calculators" });
    const fgRoot = requireShadowRoot(fgCard);
    expect(requireEl<HTMLSelectElement>(fgRoot, "#sel-tent").value).toBe("1");
    expect(
      requireEl<HTMLButtonElement>(fgRoot, 'button[data-calc="vpd"]').getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("routes prepare_heat_wave action hint to Settings Hub light_photoperiod/lights_on_time for admins only on Status and Overview cards", async () => {
    const heatHint = {
      code: "prepare_heat_wave",
      severity: "warning" as const,
      title: "Heat wave forecast (35 °C)",
      detail: "Peak 35 °C expected.\nShift lights-on to cooler night hours.",
    };
    // Status card (admin): clickable hint navigates + queues Settings handoff
    const statusTel = makeStatusTelemetryPayload({
      entry_id: "tent_heat",
      settings_path: "/kraut-control/settings",
    });
    const statusCard = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tent_heat_status",
        growbox: "Tent Heat",
        show_telemetry: true,
        language: "en",
      },
      hass: createMockHass({
        user: { is_admin: true },
        payload: statusTel,
        states: {
          "sensor.tent_heat_status": {
            state: "optimal",
            attributes: {
              active_priority: "P3",
              status_reason: "Optimal",
              action_hints: [heatHint],
            },
          },
        },
      }).hass,
    });
    const statusRoot = requireShadowRoot(statusCard);
    const hintBtn = requireEl<HTMLButtonElement>(
      statusRoot,
      '[data-action-hint="prepare_heat_wave"] [data-action="navigate-hint"]',
    );
    hintBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "tent_heat",
      groupKey: "light_photoperiod",
      rowKey: "lights_on_time",
    });

    // Status card (non-admin): hint is NOT a navigation button
    const nonAdminStatus = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tent_heat_status",
        growbox: "Tent Heat",
        show_telemetry: true,
        language: "en",
      },
      hass: createMockHass({
        user: { is_admin: false },
        payload: statusTel,
        states: {
          "sensor.tent_heat_status": {
            state: "optimal",
            attributes: {
              active_priority: "P3",
              status_reason: "Optimal",
              action_hints: [heatHint],
            },
          },
        },
      }).hass,
    });
    expect(
      requireShadowRoot(nonAdminStatus).querySelector(
        '[data-action-hint="prepare_heat_wave"] [data-action="navigate-hint"]',
      ),
    ).toBeNull();

    // Overview card (admin): clickable prepare_heat_wave hint navigates + queues Settings handoff
    const ovPayload = makeOverviewPayload({
      entry_id: "tent_ov_heat",
      settings_path: "/kraut-control/settings",
      status: {
        state: "optimal",
        label: "Optimal",
        reason: "Optimal",
        priority: "P3",
        advisor_recommendation: null,
        excluded_actuators_count: 0,
        excluded_actuator_names: [],
        timers: [],
        action_hints: [heatHint],
      },
    });
    const ovCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Tent Heat", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: ovPayload }).hass,
    });
    requireEl<HTMLButtonElement>(
      requireShadowRoot(ovCard),
      '[data-action-hint="prepare_heat_wave"] [data-action="navigate-hint"]',
    ).click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "tent_ov_heat",
      groupKey: "light_photoperiod",
      rowKey: "lights_on_time",
    });
  });
});
