/**
 * Deep behavioral, security, accessibility, lifecycle, and concurrency
 * regression suite for `frontend/src/cards/status/status-card.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cardConfigForm, cardMeta } from "../src/cards/meta.ts";
import { KrautControlStatusCard, type StatusCardConfig } from "../src/cards/status/status-card.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import {
  consumeRunHandoff,
  consumeSettingsHandoff,
  readLastActiveGrowbox,
} from "../src/shared/nav_handoff.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  HassEntityState,
  HomeAssistant,
  PhaseTipPayload,
  StatusActuatorChip,
  StatusTelemetryPayload,
} from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeStatusActuatorChip, makeStatusTelemetryPayload } from "./fixtures/payloads.ts";

describe("KrautControlStatusCard metadata, config normalization, and prototype safety", () => {
  afterEach(() => {
    cleanupDom();
    dismissFallbackToast();
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it("exposes fresh stub config, config form, and grid options aligned with cardMeta", () => {
    const meta = cardMeta("kraut-control-status-card");
    const stubA = KrautControlStatusCard.getStubConfig();
    const stubB = KrautControlStatusCard.getStubConfig();
    expect(stubA).toEqual(meta.stubConfig());
    expect(stubA).not.toBe(stubB);

    const form = KrautControlStatusCard.getConfigForm();
    const metaForm = cardConfigForm("kraut-control-status-card");
    expect(form.schema).toEqual(metaForm.schema);

    const el = new KrautControlStatusCard();
    const gridA = el.getGridOptions();
    const gridB = el.getGridOptions();
    expect(gridA).toEqual(meta.gridOptions);
    expect(gridA).not.toBe(gridB);
  });

  it("normalizes malformed, whitespace, array, and prototype-inherited config inputs safely", async () => {
    const el = await mountCard(KrautControlStatusCard, { settle: false });

    // Non-object and array configs fall back to empty config cleanly.
    el.setConfig(null as unknown as StatusCardConfig);
    await settle(el);
    expect(el.shadowRoot?.querySelector(".kc-empty-state")).not.toBeNull();

    el.setConfig(["invalid"] as unknown as StatusCardConfig);
    await settle(el);
    expect(el.shadowRoot?.querySelector(".kc-empty-state")).not.toBeNull();

    // Inherited prototype keys must not inject entity, paths, or alerts.
    const proto = {
      entity: "sensor.proto_status",
      growbox: "Proto Tent",
      lung_room_path: "/kraut-control/proto-lr",
      show_telemetry: true,
      alerts: [{ entity: "binary_sensor.proto_alert", kind: "device_fault" }],
      context_links: [{ label: "Proto Link", path: "/proto" }],
    };
    const inheritedCfg = Object.create(proto) as StatusCardConfig;
    el.setConfig(inheritedCfg);
    el.hass = createMockHass({
      states: {
        "sensor.proto_status": { state: "optimal", attributes: {} },
      },
      callWS: async () => ({ found: false }),
    }).hass;
    await settle(el);
    expect(el.shadowRoot?.querySelector(".st-primary-btn")).toBeNull();
    expect(el.shadowRoot?.querySelector("[data-context-links]")).toBeNull();

    // Whitespace-padded entity/name/growbox are trimmed; whitespace-only values are dropped;
    // non-string path overrides fail closed to null; non-object alert entries are filtered.
    el.setConfig({
      type: "  custom:kraut-control-status-card  ",
      entity: "  sensor.clean_status  ",
      name: "   ",
      growbox: "  Clean Tent  ",
      language: "   ",
      resume_entity: "   ",
      context_subtitle: "  Room context  ",
      lung_room_path: 123 as unknown as string,
      alerts: [
        null as unknown as NonNullable<StatusCardConfig["alerts"]>[number],
        { entity: "   ", kind: "device_fault" },
        { entity: "binary_sensor.real_fault", kind: "device_fault" },
      ],
    });
    el.hass = createMockHass({
      locale: { language: "   " },
      language: "en",
      states: {
        "sensor.clean_status": { state: "optimal", attributes: {} },
        "binary_sensor.real_fault": { state: "on", attributes: {} },
      },
    }).hass;
    await settle(el);
    const primaryBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(".st-primary-btn");
    expect(primaryBtn).not.toBeNull();
    // Blank name falls back to localized heading_fallback.
    expect(primaryBtn?.getAttribute("aria-label")).toBe("Controller status: Optimal");
    expect(el.shadowRoot?.querySelectorAll(".st-alert-item")).toHaveLength(1);
    expect(el.shadowRoot?.querySelector(".st-reason")?.textContent?.trim()).toBe("Room context");
  });

  it("blocks Object.prototype lookups on states, attributes, and state title dictionaries", async () => {
    const el = await mountCard(KrautControlStatusCard, { settle: false });
    el.setConfig({ entity: "toString", language: "en" });
    el.hass = createMockHass({
      states: {
        "sensor.real": { state: "optimal", attributes: {} },
      },
    }).hass;
    await settle(el);
    expect(el.shadowRoot?.querySelector(".kc-empty-state")).not.toBeNull();

    // Malformed state entry without string `state` fails closed to missing state.
    el.setConfig({ entity: "sensor.broken", language: "en" });
    el.hass = createMockHass({
      states: {
        "sensor.broken": { state: 123 as unknown as string, attributes: {} },
      },
    }).hass;
    await settle(el);
    expect(el.shadowRoot?.querySelector(".kc-empty-state")).not.toBeNull();

    // Prototype keys on attributes and state title lookup never leak functions.
    el.setConfig({
      entity: "sensor.proto_attrs",
      language: "en",
      alerts: [
        {
          entity: "binary_sensor.ok_alert",
          detail_attribute: "toString",
        },
      ],
    });
    el.hass = createMockHass({
      locale: { language: "" },
      language: "",
      states: {
        "sensor.proto_attrs": {
          state: "toString",
          attributes: {
            status_reason: { nested: true } as unknown as string,
            advisor_recommendation: 99 as unknown as string,
            manual_override_names: [null, 42, "Exhaust"],
          },
        },
        "binary_sensor.ok_alert": {
          state: "on",
          attributes: { friendly_name: "Sensor Check" },
        },
      },
      // formatEntityState returning whitespace-only falls back cleanly.
      formatEntityState: () => "   ",
    }).hass;
    await settle(el);
    expect(el.shadowRoot?.querySelector(".st-state-title")?.textContent?.trim()).toBe("toString");
    expect(el.shadowRoot?.querySelector(".st-reason")).toBeNull();
    expect(el.shadowRoot?.querySelector(".kc-alert-row-detail")).toBeNull();

    // Reactive haLang change toggles formatEntityState override cleanly.
    el.setConfig({ entity: "sensor.lang_test", language: "de" });
    const baseStates: Record<string, HassEntityState> = {
      "sensor.lang_test": { state: "heating", attributes: {} },
    };
    el.hass = createMockHass({
      locale: { language: "de" },
      states: baseStates,
      formatEntityState: () => "Aktives Heizen",
    }).hass;
    await settle(el);
    expect(el.shadowRoot?.querySelector(".st-state-title")?.textContent?.trim()).toBe(
      "Aktives Heizen",
    );

    // HA locale switches to English while card config pins German -> local DE map takes over.
    el.hass = createMockHass({
      locale: { language: "en" },
      states: baseStates,
      formatEntityState: () => "Active Heating",
    }).hass;
    await settle(el);
    expect(el.shadowRoot?.querySelector(".st-state-title")?.textContent?.trim()).toBe(
      STATUS_CARD_I18N.de.state_heating,
    );
  });
});

describe("KrautControlStatusCard strict numeric guards and statusState telemetry parity", () => {
  afterEach(() => {
    cleanupDom();
    dismissFallbackToast();
    vi.restoreAllMocks();
  });

  it("parses excluded_actuators_count strictly and never renders an empty footer on fractional or coerced inputs", async () => {
    const el = await mountCard(KrautControlStatusCard, {
      config: { entity: "sensor.tent_status", language: "en" },
      settle: false,
    });

    const invalidCounts: unknown[] = [
      0,
      -0,
      -3,
      0.5,
      0.99,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "",
      "   ",
      "NaN",
      "Infinity",
      "0.4",
      true,
      false,
      [2],
      {},
      null,
      undefined,
    ];

    for (const rawCount of invalidCounts) {
      el.hass = createMockHass({
        states: {
          "sensor.tent_status": {
            state: "optimal",
            attributes: {
              excluded_actuators_count: rawCount,
              excluded_actuator_names: ["Fan A"],
            },
          },
        },
      }).hass;
      await settle(el);
      expect(
        el.shadowRoot?.querySelector(".st-footer"),
        `unexpected footer for excluded_actuators_count=${String(rawCount)}`,
      ).toBeNull();
      expect(el.getCardSize()).toBe(2);
    }

    // Valid finite numeric strings and floats floor cleanly, filtering non-string names.
    el.hass = createMockHass({
      states: {
        "sensor.tent_status": {
          state: "optimal",
          attributes: {
            excluded_actuators_count: " 2.8 ",
            excluded_actuator_names: [null, 42, "  ", "  Exhaust  ", "Humidifier"],
          },
        },
      },
    }).hass;
    await settle(el);
    const pausedChip = el.shadowRoot?.querySelector("[data-paused-count]");
    expect(pausedChip?.getAttribute("data-paused-count")).toBe("2");
    expect(pausedChip?.querySelector("kc-tooltip")?.getAttribute("text")).toBe(
      "Exhaust, Humidifier",
    );
    expect(el.getCardSize()).toBe(3);
  });

  it("passes statusState into hasTelemetryContent for both render and getCardSize", async () => {
    const doorOnlyPayload = makeStatusTelemetryPayload({
      stability_current_pct: null,
      stability_run_avg_pct: null,
      limiting_factor: "optimal",
      co2_ppm: null,
      co2_unavailable: false,
      live_power_w: null,
      live_power_unavailable: false,
      quiet_hours_active: false,
      door_open: true,
      door_entity_id: "binary_sensor.tent_door",
      lung_room: null,
      actuators: [],
      alerts: [],
    });

    const el = await mountCard(KrautControlStatusCard, {
      config: { entity: "sensor.tent_status", growbox: "Tent 1", show_telemetry: true },
      settle: false,
    });
    const baseHass = createMockHass({
      states: {
        "sensor.tent_status": { state: "paused_door_open", attributes: {} },
      },
      payload: doorOnlyPayload,
    }).hass;
    el.hass = baseHass;
    await settle(el);

    // While paused_door_open suppresses the duplicate door chip, telemetry block and row size stay 0.
    expect(el.shadowRoot?.querySelector("[data-telemetry-block]")).toBeNull();
    expect(el.getCardSize()).toBe(2);

    // Switching status away from paused_door_open shows the door chip and adds 1 telemetry row.
    el.hass = {
      ...baseHass,
      states: {
        "sensor.tent_status": { state: "optimal", attributes: {} },
      },
    };
    await settle(el);
    expect(el.shadowRoot?.querySelector('[data-telemetry="door-open"]')).not.toBeNull();
    expect(el.getCardSize()).toBe(3);
  });

  it("guards non-finite telemetry metrics, unknown stability tone, malformed actuators, and German NBSP units", async () => {
    let payload: StatusTelemetryPayload = makeStatusTelemetryPayload({
      found: false,
    });
    let push: ((data: StatusTelemetryPayload) => void) | null = null;
    const emitPayload = (data: StatusTelemetryPayload): void => {
      push?.(data);
    };
    const el = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tent_status",
        growbox: "Tent 1",
        show_telemetry: true,
        language: "de",
        context_links: [{ label: "Zelt 1", path: "/kraut-control/zelt-1" }],
      },
      hass: {
        locale: { language: "de" },
        states: {
          "sensor.tent_status": { state: "optimal", attributes: {} },
        },
        connection: {
          subscribeMessage: async (cb) => {
            push = cb as (data: StatusTelemetryPayload) => void;
            push(payload);
            return () => undefined;
          },
        },
        callWS: async <T>(): Promise<T> => payload as T,
      },
    });

    // found: false renders no telemetry block; context_links still adds 1 row to getCardSize.
    expect(el.shadowRoot?.querySelector("[data-telemetry-block]")).toBeNull();
    expect(el.getCardSize()).toBe(3);

    // Non-finite metrics and only null actuator entries render nothing instead of empty chrome.
    payload = {
      found: true,
      language: "de",
      stability_current_pct: Number.NaN,
      stability_run_avg_pct: Number.POSITIVE_INFINITY,
      co2_ppm: Number.NaN,
      live_power_w: Number.NEGATIVE_INFINITY,
      lung_room: null,
      actuators: [null as unknown as StatusActuatorChip],
    };
    emitPayload(payload);
    await settle(el);
    expect(el.shadowRoot?.querySelector("[data-telemetry-block]")).toBeNull();

    // Muted stability level without avg, German NBSP formatting, static chips without prohibited aria-label,
    // and non-array actuators safely omitted.
    payload = {
      found: true,
      language: "de",
      stability_current_pct: 82.5,
      stability_run_avg_pct: null,
      stability_level: "unknown",
      limiting_factor: "optimal",
      stability_entity_id: "   ",
      co2_ppm: 780,
      co2_entity_id: null,
      live_power_w: 245,
      live_power_entity_id: "",
      quiet_hours_active: true,
      quiet_hours_entity_id: null,
      lung_room: null,
      actuators: "invalid" as unknown as StatusActuatorChip[],
    };
    emitPayload(payload);
    await settle(el);

    const root = el.shadowRoot!;
    const stabSpan = root.querySelector('span[data-telemetry="stability"]');
    expect(stabSpan).not.toBeNull();
    expect(stabSpan?.className).toBe("st-metric-chip");
    expect(stabSpan?.getAttribute("aria-label")).toBeNull();
    expect(stabSpan?.querySelector(".kc-sr-only")?.textContent).toContain(
      STATUS_CARD_I18N.de.stability_tooltip_optimal,
    );
    expect(stabSpan?.querySelector(".st-metric-sub")).toBeNull();

    const co2Span = root.querySelector('span[data-telemetry="co2"]');
    expect(co2Span?.getAttribute("aria-label")).toBeNull();
    expect(co2Span?.querySelector(".kc-sr-only")?.textContent).toContain("CO₂");
    expect(co2Span?.textContent).toContain("780\u00a0ppm");

    const pwrSpan = root.querySelector('span[data-telemetry="power"]');
    expect(pwrSpan?.getAttribute("aria-label")).toBeNull();
    expect(pwrSpan?.querySelector(".kc-sr-only")?.textContent).toContain("Leistung");
    expect(pwrSpan?.textContent).toContain("245\u00a0W");

    expect(root.querySelector('span[data-telemetry="quiet-hours"]')).not.toBeNull();
    expect(root.querySelector(".st-actuators-row")).toBeNull();
    expect(root.querySelector(".st-lung-wrap")).toBeNull();

    // Lung-room-only telemetry omits .st-telemetry-row, .st-actuators-row, and .has-divider.
    payload = {
      found: true,
      language: "de",
      lung_room: {
        room_name: "   ",
        temp_c: null,
        rh_pct: null,
        moisture_delta_g_m3: null,
        status_entity_id: "sensor.lr_status",
        navigation_path: null,
      },
      actuators: [],
    };
    emitPayload(payload);
    await settle(el);
    const lungWrap = root.querySelector(".st-lung-wrap");
    expect(lungWrap).not.toBeNull();
    expect(lungWrap?.classList.contains("has-divider")).toBe(false);
    expect(root.querySelector(".st-telemetry-row")).toBeNull();
    expect(root.querySelector(".st-lung-vals")).toBeNull();
    expect(
      root.querySelector('[data-telemetry="lung-room"]')?.getAttribute("aria-label"),
    ).toBeNull();
  });
});

describe("KrautControlStatusCard fail-closed nav path sanitization and alert/chip consistency", () => {
  const pushedPaths: string[] = [];

  beforeEach(() => {
    pushedPaths.length = 0;
    window.sessionStorage.clear();
    vi.spyOn(window.history, "pushState").mockImplementation((_data, _unused, url) => {
      pushedPaths.push(String(url));
    });
  });

  afterEach(() => {
    cleanupDom();
    dismissFallbackToast();
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it("rejects unsafe schemes, protocol-relative, backslash, whitespace, and control-char paths fail-closed", async () => {
    const moreInfoIds: string[] = [];
    const onMoreInfo = (ev: Event): void => {
      moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    };
    window.addEventListener("hass-more-info", onMoreInfo);

    try {
      const unsafePaths = [
        "javascript:alert(1)",
        "//evil.example/steal",
        "/\\evil.example/steal",
        "/kraut-control/bad path",
        "/kraut-control/bad\npath",
        "/kraut-control/bad\x7fpath",
        "/kraut-control/bad\x85path",
      ];

      const el = await mountCard(KrautControlStatusCard, { settle: false });

      for (const unsafe of unsafePaths) {
        const telemetry = makeStatusTelemetryPayload({
          entry_id: "tent_safe",
          settings_path: unsafe,
          devices_path: unsafe,
          journal_path: unsafe,
          lung_room: {
            room_name: "Basement",
            temp_c: 20,
            rh_pct: 50,
            moisture_delta_g_m3: null,
            status_entity_id: "sensor.basement_status",
            navigation_path: "/kraut-control/valid-lung-room",
          },
          alerts: [
            null as unknown as NonNullable<StatusTelemetryPayload["alerts"]>[number],
            {
              kind: "device_fault",
              severity: "error",
              title: "Fan fault",
              detail: "Offline",
              entity_id: "binary_sensor.fan_fault",
              navigation_path: unsafe,
            },
          ],
          actuators: [],
        });

        el.setConfig({
          entity: "sensor.tent_status",
          growbox: "Tent Safe",
          show_telemetry: true,
          lung_room_path: unsafe,
          devices_path: unsafe,
          journal_path: unsafe,
          field_guide_path: unsafe,
          language: "en",
        });
        el.hass = createMockHass({
          user: { is_admin: true },
          states: {
            "sensor.tent_status": {
              state: "out_of_range",
              attributes: {
                active_priority: "P2_CLIMATE",
                excluded_actuators_count: 1,
                excluded_actuator_names: ["Fan"],
                limited_actuators: [
                  {
                    role: "exhaust_fan",
                    role_label: "Exhaust",
                    kind: "user_max",
                    unconstrained_pct: 80,
                    applied_pct: 50,
                    relevant: true,
                  },
                ],
                action_hints: [
                  {
                    code: "check_filter",
                    severity: "warning",
                    title: "Check filter",
                    detail: "95%",
                  },
                ],
              },
            },
          },
          payload: telemetry,
        }).hass;
        await settle(el);

        const root = el.shadowRoot!;
        // Unsafe settings/devices/journal paths never render clickable navigation buttons.
        expect(root.querySelector("button[data-limited-settings]")).toBeNull();
        expect(root.querySelector("span[data-limited-settings]")).not.toBeNull();
        expect(root.querySelector("button[data-paused-count]")).toBeNull();
        expect(root.querySelector("span[data-paused-count]")).not.toBeNull();
        expect(root.querySelector('[data-action="navigate-hint"]')).toBeNull();

        // Explicit unsafe lung_room_path fails closed to status_entity_id more-info (not room.navigation_path).
        const lungBtn = root.querySelector<HTMLButtonElement>('button[data-telemetry="lung-room"]');
        expect(lungBtn?.querySelector(".st-lung-chevron")?.getAttribute("icon")).toBe(
          "mdi:open-in-new",
        );

        // Unsafe field_guide_path fails closed to null on priority badge (external GitHub link).
        const badge = root.querySelector("kc-priority-badge") as
          | (HTMLElement & { fieldGuidePath?: string | null })
          | null;
        expect(badge?.fieldGuidePath).toBeNull();
      }

      // Clicking lung-room button dispatches more-info rather than navigating.
      el.shadowRoot
        ?.querySelector<HTMLButtonElement>('button[data-telemetry="lung-room"]')
        ?.click();
      expect(moreInfoIds).toContain("sensor.basement_status");
      expect(pushedPaths).toEqual([]);
      expect(consumeSettingsHandoff()).toBeNull();
      expect(consumeRunHandoff()).toBeNull();
    } finally {
      window.removeEventListener("hass-more-info", onMoreInfo);
    }
  });

  it("upgrades legacy AKF alert consistently with telemetry journal_path and handles missing entry_id and alert kinds", async () => {
    const telemetry = makeStatusTelemetryPayload({
      entry_id: "",
      settings_path: "/kraut-control/settings",
      journal_path: "/kraut-control/akf-journal",
      devices_path: "/kraut-control/devices",
      alerts: undefined,
      carbon_filter_replace: null,
      actuators: [],
    });

    const el = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tent_status",
        growbox: "Tent X",
        show_telemetry: true,
        field_guide_path: "field-guide",
        language: "en",
        alerts: [
          // Legacy AKF alert without navigation_path upgrades using telemetry.journal_path.
          {
            entity: "sensor.akf_wear",
            kind: "carbon_filter_replace",
            above: 80,
          },
          // Interactive alert without kind omits data-alert-kind.
          {
            entity: "binary_sensor.generic_warn",
            name: "Generic Warning",
          },
        ],
      },
      hass: createMockHass({
        user: { is_admin: true },
        states: {
          "sensor.tent_status": {
            state: "out_of_range",
            attributes: {
              active_priority: "P3",
              limited_actuators: [
                {
                  role: "exhaust_fan",
                  role_label: "Exhaust",
                  kind: "user_max",
                  unconstrained_pct: 90,
                  applied_pct: 50,
                  relevant: true,
                },
              ],
              action_hints: [
                {
                  code: "check_filter",
                  severity: "warning",
                  title: "Check filter",
                  detail: "",
                },
              ],
            },
          },
          "sensor.akf_wear": { state: "92" },
          "binary_sensor.generic_warn": { state: "on" },
        },
        payload: telemetry,
      }).hass,
    });

    const root = el.shadowRoot!;
    const badge = root.querySelector("kc-priority-badge") as
      | (HTMLElement & { fieldGuidePath?: string | null })
      | null;
    expect(badge?.fieldGuidePath).toBe("field-guide");

    const akfBtn = root.querySelector<HTMLButtonElement>(
      'button[data-alert-kind="carbon_filter_replace"]',
    );
    expect(akfBtn?.querySelector(".st-alert-affordance")?.getAttribute("icon")).toBe(
      "mdi:chevron-right",
    );
    expect(akfBtn?.title).toBe(STATUS_CARD_I18N.en.open_journal);
    akfBtn?.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/akf-journal");
    expect(consumeRunHandoff()).toEqual({ tab: "overview", scrollTo: "akf" });

    // Generic alert without kind omits data-alert-kind.
    const genericBtn = root.querySelector<HTMLButtonElement>(
      'button[data-alert-entity="binary_sensor.generic_warn"]',
    );
    expect(genericBtn?.hasAttribute("data-alert-kind")).toBe(false);

    // Limited settings & non-AKF/AKF hint navigation without entry_id omit scopeId/entryId.
    root.querySelector<HTMLButtonElement>('[data-limited-settings="info"] button')?.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({ openLimits: true });

    root.querySelector<HTMLButtonElement>('button[data-action="navigate-hint"]')?.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/akf-journal");
    expect(consumeRunHandoff()).toEqual({ tab: "overview", scrollTo: "akf" });

    // Non-AKF hint target (raise_light -> devices) navigates without queueing run handoff.
    el.hass = createMockHass({
      user: { is_admin: true },
      states: {
        "sensor.tent_status": {
          state: "out_of_range",
          attributes: {
            action_hints: [
              {
                code: "raise_light",
                severity: "info",
                title: "Raise light",
                detail: "",
              },
            ],
          },
        },
      },
      payload: telemetry,
    }).hass;
    await settle(el);
    root.querySelector<HTMLButtonElement>('button[data-action="navigate-hint"]')?.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/devices");
    expect(consumeRunHandoff()).toBeNull();

    // Static telemetry alert without kind or entity omits data-alert-kind and renders <div.is-static>.
    const staticAlertPayload = makeStatusTelemetryPayload({
      alerts: [
        {
          kind: "" as NonNullable<StatusTelemetryPayload["alerts"]>[number]["kind"],
          severity: "info",
          title: "Notice without entity",
          detail: "",
          entity_id: null,
          navigation_path: null,
        },
      ],
      carbon_filter_replace: null,
      actuators: [],
    });
    el.hass = createMockHass({
      states: { "sensor.tent_status": { state: "optimal", attributes: {} } },
      payload: staticAlertPayload,
    }).hass;
    await settle(el);
    const staticAlert = root.querySelector("div.st-alert-item.is-static");
    expect(staticAlert).not.toBeNull();
    expect(staticAlert?.hasAttribute("data-alert-kind")).toBe(false);
  });
});

describe("KrautControlStatusCard ARIA busy states, actuator static SR text, and focus restoration", () => {
  afterEach(() => {
    cleanupDom();
    dismissFallbackToast();
    vi.restoreAllMocks();
  });

  it("sets aria-busy strictly during in-flight actions and exposes SR status text on static actuator chips", async () => {
    let resolveResume!: () => void;
    let resolveHint!: () => void;
    let resumeCalls = 0;
    let hintCalls = 0;
    const toastTargets: EventTarget[] = [];
    const onNotif = (ev: Event): void => {
      if (ev.target) toastTargets.push(ev.target);
    };
    window.addEventListener("hass-notification", onNotif);

    try {
      const el = await mountCard(KrautControlStatusCard, {
        config: {
          entity: "sensor.tent_status",
          resume_entity: "button.tent_resume",
          growbox: "Tent A",
          show_telemetry: true,
          language: "en",
        },
        hass: {
          locale: { language: "en" },
          states: {
            "sensor.tent_status": {
              state: "paused_maintenance",
              attributes: {
                action_hints: [
                  {
                    code: "check_filter",
                    severity: "warning",
                    title: "Check filter",
                    detail: "",
                  },
                ],
              },
            },
            "button.tent_resume": { state: "unknown" },
          },
          callService: () => {
            resumeCalls += 1;
            return new Promise<void>((resolve) => {
              resolveResume = resolve;
            });
          },
          callWS: <T>(msg: Record<string, unknown>): Promise<T> => {
            if (msg.type === "kraut_control/snooze_action_hint") {
              hintCalls += 1;
              return new Promise<T>((resolve) => {
                resolveHint = () => resolve({ ok: true } as T);
              });
            }
            return Promise.resolve(
              makeStatusTelemetryPayload({
                actuators: [
                  // Static non-nominal actuator with blank icon, blank actual_label, and blank name/role_label.
                  makeStatusActuatorChip({
                    entity_id: "   ",
                    role: "",
                    role_label: "",
                    name: "",
                    icon: "   ",
                    actual_label: 123 as unknown as string,
                    control_state: "excluded",
                    reason_label: "",
                  }),
                  // Interactive actuator with empty tooltip omits title attribute cleanly.
                  makeStatusActuatorChip({
                    entity_id: "fan.nameless",
                    role: "exhaust_fan",
                    role_label: "",
                    name: "",
                    actual_is_on: true,
                    actual_label: "50%",
                    control_state: "active",
                    reason_label: "",
                  }),
                  // Static nominal actuator with empty tooltip omits title and sr-only status.
                  makeStatusActuatorChip({
                    entity_id: undefined,
                    role: "heater",
                    role_label: "",
                    name: "",
                    actual_is_on: false,
                    actual_label: "Off",
                    control_state: "active",
                    reason_label: "",
                  }),
                ],
              }) as T,
            );
          },
        },
      });

      const root = el.shadowRoot!;
      const resumeBtn = root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]')!;
      const snoozeBtn = root.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]')!;
      const dismissBtn = root.querySelector<HTMLButtonElement>('[data-action="dismiss-hint"]')!;

      // Idle state: no aria-busy.
      expect(resumeBtn.getAttribute("aria-busy")).toBeNull();
      expect(snoozeBtn.getAttribute("aria-busy")).toBeNull();

      // In-flight state: aria-busy="true" and disabled on both controls.
      // Synchronous double-click before Lit flushes `disabled` must still fire only one service/WS call.
      resumeBtn.click();
      resumeBtn.click();
      snoozeBtn.click();
      snoozeBtn.click();
      await settle(el);
      expect(resumeCalls).toBe(1);
      expect(hintCalls).toBe(1);
      expect(resumeBtn.getAttribute("aria-busy")).toBe("true");
      expect(resumeBtn.disabled).toBe(true);
      expect(snoozeBtn.getAttribute("aria-busy")).toBe("true");
      expect(snoozeBtn.disabled).toBe(true);
      expect(dismissBtn.getAttribute("aria-busy")).toBe("true");
      expect(dismissBtn.disabled).toBe(true);

      resolveResume();
      resolveHint();
      await settle(el);
      expect(resumeBtn.getAttribute("aria-busy")).toBeNull();
      expect(resumeBtn.disabled).toBe(false);
      expect(snoozeBtn.getAttribute("aria-busy")).toBeNull();
      expect(snoozeBtn.disabled).toBe(false);
      // Both showToast calls dispatch from the card host element (`{ host: this }`).
      expect(toastTargets).toEqual([el, el]);

      // Synchronous click right after hass marks resume_entity unavailable (before Lit flushes `disabled`)
      // must be blocked without invoking the service, and once settled button stays disabled without aria-busy.
      el.hass = {
        ...el.hass!,
        states: {
          ...el.hass!.states,
          "button.tent_resume": { state: "unavailable" },
        },
      };
      resumeBtn.click();
      await settle(el);
      expect(resumeCalls).toBe(1);
      expect(resumeBtn.disabled).toBe(true);
      expect(resumeBtn.getAttribute("aria-busy")).toBeNull();

      // Static actuator chips never use prohibited aria-label on <span>, render status icons only (no leading role icon), and expose SR status text.
      const staticChips = Array.from(root.querySelectorAll<HTMLElement>("span.st-act-chip"));
      expect(staticChips).toHaveLength(2);
      expect(staticChips[0].getAttribute("aria-label")).toBeNull();
      expect(staticChips[0].querySelector(".st-act-status-icon")?.getAttribute("icon")).toBe(
        "mdi:pause-circle-outline",
      );
      expect(staticChips[0].querySelector(".kc-sr-only")?.textContent).toContain(
        STATUS_CARD_I18N.en.actuator_paused,
      );
      expect(staticChips[1].hasAttribute("title")).toBe(false);
      expect(staticChips[1].querySelector("ha-icon")).toBeNull();
      expect(staticChips[1].querySelector(".kc-sr-only")).toBeNull();

      const namelessBtn = root.querySelector<HTMLButtonElement>(
        'button.st-act-chip[data-actuator-role="exhaust_fan"]',
      );
      expect(namelessBtn?.hasAttribute("title")).toBe(false);
    } finally {
      window.removeEventListener("hass-notification", onNotif);
    }
  });

  it("restores keyboard focus after hydrate and telemetry retries without stealing user focus", async () => {
    let hydrateAttempt = 0;
    const hydrateEl = await mountCard(KrautControlStatusCard, {
      config: { growbox: "Focus Tent", language: "en" },
      hass: createMockHass({
        states: { "sensor.focus_status": { state: "optimal", attributes: {} } },
        callWS: async () => {
          hydrateAttempt += 1;
          if (hydrateAttempt <= 2) {
            throw new Error("temporary offline");
          }
          return {
            found: true,
            language: "en",
            heading: "",
            status_entity_id: "sensor.focus_status",
            entry_id: "entry_focus",
            growbox: "Focus Tent",
            field_guide_path: "/kraut-control/field-guide",
          } as PhaseTipPayload;
        },
      }).hass,
    });

    // Retry #1 fails again -> focus returns to retry-hydrate button.
    const retryHydrateBtn = hydrateEl.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="retry-hydrate"]',
    )!;
    retryHydrateBtn.click();
    await settle(hydrateEl);
    expect(hydrateEl.shadowRoot?.activeElement?.getAttribute("data-action")).toBe("retry-hydrate");

    // Retry #2 succeeds -> focus moves to .st-primary-btn and active growbox is remembered.
    hydrateEl.shadowRoot
      ?.querySelector<HTMLButtonElement>('[data-action="retry-hydrate"]')
      ?.click();
    await settle(hydrateEl);
    expect(hydrateEl.shadowRoot?.activeElement?.classList.contains("st-primary-btn")).toBe(true);
    expect(readLastActiveGrowbox()).toEqual({ entryId: "entry_focus", growbox: "Focus Tent" });

    // Telemetry retry focus restoration: failure -> retry button; static telemetry -> .st-primary-btn;
    // clickable telemetry -> first telemetry button; existing focus in shadowRoot -> preserved.
    let telAttempt = 0;
    const telEl = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tel_status",
        growbox: "Tel Focus",
        show_telemetry: true,
        language: "en",
      },
      hass: createMockHass({
        states: { "sensor.tel_status": { state: "optimal", attributes: {} } },
        callWS: async () => {
          telAttempt += 1;
          if (telAttempt <= 2) {
            throw new Error("tel failed");
          }
          if (telAttempt === 3) {
            // Static-only telemetry (no buttons inside telemetry block)
            return makeStatusTelemetryPayload({
              stability_entity_id: null,
              co2_ppm: null,
              live_power_w: null,
              lung_room: null,
              actuators: [],
            });
          }
          return makeStatusTelemetryPayload();
        },
      }).hass,
    });

    expect(telEl.getCardSize()).toBe(3);

    // Retry #1 fails -> focus lands on retry-telemetry button.
    telEl.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry-telemetry"]')?.click();
    await settle(telEl);
    expect(telEl.shadowRoot?.activeElement?.getAttribute("data-action")).toBe("retry-telemetry");

    // Retry #2 succeeds with static-only telemetry -> focus falls back to .st-primary-btn.
    telEl.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry-telemetry"]')?.click();
    await settle(telEl);
    expect(telEl.shadowRoot?.activeElement?.classList.contains("st-primary-btn")).toBe(true);

    // Force an error again, focus .st-primary-btn while retrying -> must NOT steal focus!
    let resolveDeferredTel!: (v: StatusTelemetryPayload) => void;
    const deferredEl = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tel_status",
        growbox: "Tel Deferred",
        show_telemetry: true,
        language: "en",
      },
      hass: createMockHass({
        states: { "sensor.tel_status": { state: "optimal", attributes: {} } },
        callWS: () => Promise.reject(new Error("initial error")),
      }).hass,
    });
    deferredEl.hass = createMockHass({
      states: { "sensor.tel_status": { state: "optimal", attributes: {} } },
      callWS: () =>
        new Promise<StatusTelemetryPayload>((resolve) => {
          resolveDeferredTel = resolve;
        }),
    }).hass;
    deferredEl.shadowRoot
      ?.querySelector<HTMLButtonElement>('[data-action="retry-telemetry"]')
      ?.click();
    await settle(deferredEl);
    const primaryBtn = deferredEl.shadowRoot!.querySelector<HTMLButtonElement>(".st-primary-btn")!;
    primaryBtn.focus();
    resolveDeferredTel(makeStatusTelemetryPayload());
    await settle(deferredEl);
    expect(deferredEl.shadowRoot?.activeElement).toBe(primaryBtn);

    // When shadowRoot has no activeElement, telemetry retry moves focus to first telemetry button.
    let failNext = true;
    const btnFocusEl = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tel_status",
        growbox: "Tel Btn Focus",
        show_telemetry: true,
        language: "en",
      },
      hass: createMockHass({
        states: { "sensor.tel_status": { state: "optimal", attributes: {} } },
        callWS: async () => {
          if (failNext) {
            failNext = false;
            throw new Error("err");
          }
          return makeStatusTelemetryPayload();
        },
      }).hass,
    });
    btnFocusEl.shadowRoot
      ?.querySelector<HTMLButtonElement>('[data-action="retry-telemetry"]')
      ?.click();
    await settle(btnFocusEl);
    expect(btnFocusEl.shadowRoot?.activeElement?.getAttribute("data-telemetry")).toBe("stability");

    // Preserve user focus during hydrate retry when focus already moved inside shadowRoot.
    let resolveHydrateDeferred!: (v: PhaseTipPayload) => void;
    let firstHydrateErr = true;
    const keepFocusEl = await mountCard(KrautControlStatusCard, {
      config: { growbox: "Keep Focus", language: "en" },
      hass: createMockHass({
        states: { "sensor.keep_status": { state: "optimal", attributes: {} } },
        callWS: () => {
          if (firstHydrateErr) {
            firstHydrateErr = false;
            return Promise.reject(new Error("err"));
          }
          return new Promise<PhaseTipPayload>((resolve) => {
            resolveHydrateDeferred = resolve;
          });
        },
      }).hass,
    });
    keepFocusEl.shadowRoot
      ?.querySelector<HTMLButtonElement>('[data-action="retry-hydrate"]')
      ?.click();
    await settle(keepFocusEl);
    // Simulate focus already held by the host while skeleton is mounted so retry does not steal it.
    keepFocusEl.tabIndex = -1;
    keepFocusEl.focus();
    resolveHydrateDeferred({
      found: true,
      language: "en",
      heading: "",
      status_entity_id: "sensor.keep_status",
      field_guide_path: null,
    });
    await settle(keepFocusEl);
    expect(document.activeElement).toBe(keepFocusEl);
    expect(keepFocusEl.shadowRoot?.activeElement).toBeNull();
  });
});

describe("KrautControlStatusCard lifecycle, disconnect/reconnect, concurrency, and watch keys", () => {
  afterEach(() => {
    cleanupDom();
    dismissFallbackToast();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("defers hydration while disconnected, honors reconnect cooldown, and restarts countdown on reconnect", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));

    let hydrateCalls = 0;
    let returnFound = false;
    const el = new KrautControlStatusCard();
    el.setConfig({ growbox: "Detached Tent", language: "en" });
    el.hass = createMockHass({
      states: {
        "sensor.detached_status": {
          state: "inspection_light",
          attributes: {
            inspection_light_active: true,
            inspection_light_ends_at: "2026-12-18T12:06:00Z",
          },
        },
      },
      callWS: async () => {
        hydrateCalls += 1;
        if (!returnFound) {
          return { found: false } as PhaseTipPayload;
        }
        return {
          found: true,
          language: "en",
          heading: "",
          status_entity_id: "sensor.detached_status",
        } as PhaseTipPayload;
      },
    }).hass;

    // Never fires WS while disconnected.
    await Promise.resolve();
    expect(hydrateCalls).toBe(0);

    // Connecting triggers initial hydration (not found -> starts 15 s cooldown).
    document.body.appendChild(el);
    await settle(el);
    expect(hydrateCalls).toBe(1);
    expect(el.shadowRoot?.textContent).toContain(STATUS_CARD_I18N.en.empty_growbox);

    // Reconnecting before cooldown expires does not spam WS.
    el.remove();
    vi.advanceTimersByTime(5_000);
    document.body.appendChild(el);
    await settle(el);
    expect(hydrateCalls).toBe(1);

    // Reconnecting after cooldown expires retries and resolves entity + active timer.
    el.remove();
    returnFound = true;
    vi.advanceTimersByTime(11_000);
    document.body.appendChild(el);
    await settle(el);
    expect(hydrateCalls).toBe(2);
    expect(el.shadowRoot?.querySelector('[data-timer-kind="inspection_light"]')).not.toBeNull();

    // Detaching and reattaching with an active timer restarts the countdown via _hasActiveTimers.
    el.remove();
    vi.advanceTimersByTime(60_000);
    document.body.appendChild(el);
    await settle(el);
    expect(
      el.shadowRoot?.querySelector('[data-timer-kind="inspection_light"]')?.textContent,
    ).toContain("5 min left");

    // Advance 30 s while connected -> interval ticks cleanly.
    await vi.advanceTimersByTimeAsync(60_000);
    await settle(el);
    expect(
      el.shadowRoot?.querySelector('[data-timer-kind="inspection_light"]')?.textContent,
    ).toContain("4 min left");
  });

  it("isolates resume vs action-hint sequences and cancels both cleanly on disconnect or hass=null", async () => {
    let resolveResume!: () => void;
    let resolveHint!: () => void;
    const notifications: string[] = [];
    const onNotif = (ev: Event): void => {
      notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    window.addEventListener("hass-notification", onNotif);

    try {
      const el: KrautControlStatusCard = await mountCard(KrautControlStatusCard, {
        config: {
          entity: "sensor.tent_status",
          resume_entity: "button.resume_old",
          language: "en",
        },
        hass: {
          locale: { language: "en" },
          states: {
            "sensor.tent_status": {
              state: "paused_maintenance",
              attributes: {
                action_hints: [
                  {
                    code: "check_filter",
                    severity: "warning",
                    title: "Check filter",
                    detail: "",
                  },
                ],
              },
            },
          },
          callService: () =>
            new Promise<void>((resolve) => {
              resolveResume = resolve;
            }),
          callWS: <T>(): Promise<T> =>
            new Promise<T>((resolve) => {
              resolveHint = () => resolve({ ok: true } as T);
            }),
        },
      });

      const root = el.shadowRoot!;
      root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]')?.click();
      root.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]')?.click();
      await settle(el);

      // Changing resume_entity cancels ONLY the in-flight resume call without stranding _hintBusy.
      el.setConfig({
        entity: "sensor.tent_status",
        resume_entity: "button.resume_new",
        language: "en",
      });
      await settle(el);
      expect(
        root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]')?.disabled,
      ).toBe(false);
      expect(root.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]')?.disabled).toBe(
        true,
      );

      // Stale resume resolves -> discarded (no resumed toast).
      resolveResume();
      await settle(el);
      expect(notifications).toEqual([]);

      // Still-valid hint resolves -> toast fires and clears _hintBusy.
      resolveHint();
      await settle(el);
      expect(notifications).toEqual([STATUS_CARD_I18N.en.action_hint_snoozed_toast]);
      expect(root.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]')?.disabled).toBe(
        false,
      );

      // Setting hass = null mid-flight cancels both resume and hint and discards late resolutions.
      notifications.length = 0;
      root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]')?.click();
      root.querySelector<HTMLButtonElement>('[data-action="dismiss-hint"]')?.click();
      await settle(el);
      el.hass = null;
      await settle(el);
      resolveResume();
      resolveHint();
      await settle(el);
      expect(notifications).toEqual([]);
      expect(root.querySelector(".kc-alert.is-error")).toBeNull();
    } finally {
      window.removeEventListener("hass-notification", onNotif);
    }
  });

  it("guards action-hint calls without callWS and watches actuator/alert detail transitions in fallback telemetry", async () => {
    const el = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tent_status",
        show_telemetry: true,
        alerts: [
          { entity: "   ", kind: "device_fault" },
          {
            entity: "binary_sensor.missing_alert",
            kind: "device_fault",
            detail_attribute: "fault_summary",
          },
          {
            entity: "binary_sensor.live_alert",
            kind: "device_fault",
            detail_attribute: "fault_summary",
          },
        ],
        language: "en",
      },
      settle: false,
    });

    // Missing callWS: clicking snooze-hint returns early without error or stuck busy state;
    // telemetry with no transport renders nothing (neither skeleton nor error).
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_status": {
          state: "out_of_range",
          attributes: {
            action_hints: [
              { code: "check_filter", severity: "info", title: "Check filter", detail: "" },
            ],
          },
        },
      },
    } as unknown as HomeAssistant;
    await settle(el);
    expect(el.shadowRoot?.querySelector("[data-telemetry-block]")).toBeNull();
    expect(el.shadowRoot?.querySelector(".st-telemetry-skel")).toBeNull();
    const snoozeBtn = el.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="snooze-hint"]',
    )!;
    snoozeBtn.click();
    await settle(el);
    expect(snoozeBtn.disabled).toBe(false);
    expect(el.shadowRoot?.querySelector(".kc-alert.is-error")).toBeNull();

    // Fallback callWS watch key reacts to actuator attribute changes and alert detail_attribute changes.
    let wsCalls = 0;
    const telemetry = makeStatusTelemetryPayload({
      live_power_entity_id: "sensor.power_live",
      actuators: [
        makeStatusActuatorChip({ entity_id: "fan.exhaust" }),
        makeStatusActuatorChip({ entity_id: "fan.missing" }),
      ],
      alerts: [
        {
          kind: "device_fault",
          severity: "error",
          title: "Fault",
          detail: "Detail",
          entity_id: "binary_sensor.tel_alert",
        },
        {
          kind: "sensor_degraded",
          severity: "warning",
          title: "No entity",
          detail: "",
          entity_id: null,
        },
      ],
    });
    const buildFallbackHass = (pct: number, faultSummary: string): HomeAssistant => ({
      locale: { language: "en" },
      states: {
        "sensor.tent_status": { state: "optimal", attributes: {} },
        "sensor.power_live": { state: "340.1" },
        "fan.exhaust": {
          state: "on",
          attributes: { percentage: pct, temperature: 24, humidity: 55, current_position: 80 },
        },
        "binary_sensor.live_alert": {
          state: "on",
          attributes: { fault_summary: faultSummary },
        },
        "binary_sensor.tel_alert": { state: "on" },
      },
      callWS: async <T>(): Promise<T> => {
        wsCalls += 1;
        return telemetry as T;
      },
    });

    el.hass = buildFallbackHass(50, "Fan A");
    await settle(el);
    expect(wsCalls).toBe(1);

    // Actuator percentage change triggers fallback refresh.
    el.hass = buildFallbackHass(75, "Fan A");
    await settle(el);
    expect(wsCalls).toBe(2);

    // Alert detail_attribute change triggers fallback refresh.
    el.hass = buildFallbackHass(75, "Fan B");
    await settle(el);
    expect(wsCalls).toBe(3);

    // Action hint call without entity_id (if config clears entity after button ref captured) omits entity_id.
    const sentHintMsgs: Record<string, unknown>[] = [];
    const hintEl = await mountCard(KrautControlStatusCard, {
      config: { entity: "sensor.tent_status", language: "en" },
      hass: createMockHass({
        states: {
          "sensor.tent_status": {
            state: "out_of_range",
            attributes: {
              action_hints: [
                { code: "check_filter", severity: "info", title: "Check filter", detail: "" },
              ],
            },
          },
        },
        callWS: async (msg) => {
          sentHintMsgs.push(msg);
          return { ok: true };
        },
      }).hass,
    });
    const capturedSnooze = hintEl.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="snooze-hint"]',
    )!;
    // Clearing entity before dispatching click exercises the omitted entity_id & growbox path.
    hintEl.setConfig({ language: "en" });
    capturedSnooze.click();
    await settle(hintEl);
    expect(sentHintMsgs).toContainEqual({
      type: "kraut_control/snooze_action_hint",
      code: "check_filter",
      dismiss: false,
    });
  });

  it("renders merged actuator pills, mobile live climate strip, folded devices_nav footer, localized advisor summary, startup grace, and localized HA errors", async () => {
    const pushedPaths: string[] = [];
    const moreInfoIds: string[] = [];
    const onMoreInfo = (ev: Event): void => {
      const id = (ev as CustomEvent<{ entityId?: string }>).detail?.entityId;
      if (id) moreInfoIds.push(id);
    };
    window.addEventListener("hass-more-info", onMoreInfo);
    vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
      if (typeof url === "string") pushedPaths.push(url);
    });

    try {
      const telemetry = makeStatusTelemetryPayload({
        entry_id: "entry_m3",
        growbox: "Blütezelt 1",
        language: "de",
        advisor_recommendation: "Luftfeuchte leicht zu hoch — Abluft erhöhen empfohlen",
        devices_path: "/kraut-control/bluetezelt-devices",
        devices_nav: {
          total_count: 4,
          active_count: 3,
          paused_count: 1,
          fault_count: 2,
          path: "/kraut-control/bluetezelt-devices",
        },
        actuators: [
          makeStatusActuatorChip({
            actuator_id: "fan.circ_1",
            entity_id: "fan.circ_1",
            role: "circulation_fan",
            name: "Umluft 1",
            role_label: "Umluft",
            actual_is_on: true,
            actual_label: "10\u00a0%",
          }),
          makeStatusActuatorChip({
            actuator_id: "fan.circ_2",
            entity_id: "fan.circ_2",
            role: "circulation_fan",
            name: "Umluft 2",
            role_label: "Umluft",
            actual_is_on: true,
            actual_label: "10\u00a0%",
          }),
          makeStatusActuatorChip({
            actuator_id: "fan.circ_3",
            entity_id: "fan.circ_3",
            role: "circulation_fan",
            name: "Umluft 3",
            role_label: "Umluft",
            actual_is_on: true,
            actual_label: "10\u00a0%",
            is_unavailable: true,
          }),
        ],
      });

      const el = await mountCard(KrautControlStatusCard, {
        config: {
          entity: "sensor.bluetezelt_controller_status",
          growbox: "Blütezelt 1",
          show_telemetry: true,
          language: "de",
        },
        hass: createMockHass({
          language: "de",
          states: {
            "sensor.bluetezelt_controller_status": {
              state: "advisor_observing",
              attributes: {
                advisor_recommendation: "Fallback attr text",
                startup_grace_active: true,
              },
            },
            "sensor.bluetezelt_leaf_vpd": { state: "1.18" },
            "sensor.bluetezelt_canopy_temperature": { state: "24.6" },
            "sensor.bluetezelt_canopy_humidity": { state: "52.4" },
          },
          payload: telemetry,
        }).hass,
      });

      const root = el.shadowRoot!;
      expect(root.querySelector("ha-card.has-telemetry")).not.toBeNull();
      // Prefers localized payload.advisor_recommendation over raw attribute fallback.
      expect(root.querySelector(".st-reason")?.textContent?.trim()).toBe(
        "Luftfeuchte leicht zu hoch — Abluft erhöhen empfohlen",
      );
      // Calm startup-grace context chip renders in German.
      const graceChip = root.querySelector('[data-startup-grace="true"]');
      expect(graceChip?.textContent).toContain("Anlaufphase");

      // Mobile live climate strip renders all 3 readings and dispatches more-info on click.
      const climateTiles = root.querySelectorAll<HTMLButtonElement>(".st-climate-tile");
      expect(climateTiles).toHaveLength(3);
      expect(climateTiles[0].textContent).toContain("1,18\u00a0kPa");
      expect(climateTiles[1].textContent).toContain("24,6\u00a0°C");
      expect(climateTiles[2].textContent).toContain("52,4\u00a0%");
      climateTiles[0].click();
      expect(moreInfoIds).toEqual(["sensor.bluetezelt_leaf_vpd"]);

      // Identical healthy circulation fans merge into 2× Umluft while faulted 3rd fan stays separate.
      const actChips = root.querySelectorAll<HTMLButtonElement>(".st-act-chip");
      expect(actChips).toHaveLength(2);
      expect(actChips[0].getAttribute("data-actuator-count")).toBe("2");
      expect(actChips[0].textContent).toContain("2× Umluft");
      expect(actChips[0].textContent).toContain("10\u00a0%");
      expect(actChips[1].classList.contains("tone-error")).toBe(true);
      expect(actChips[1].textContent).toContain("Umluft 3");

      // Clicking merged multi-device pill navigates to devices_path and remembers growbox.
      actChips[0].click();
      expect(pushedPaths.at(-1)).toBe("/kraut-control/bluetezelt-devices");
      expect(readLastActiveGrowbox()).toEqual({ entryId: "entry_m3", growbox: "Blütezelt 1" });

      // Folded Devices & Control footer renders active/total + fault + paused badges and navigates.
      const navFooter = root.querySelector<HTMLButtonElement>('[data-telemetry="devices-nav"]')!;
      expect(navFooter).not.toBeNull();
      expect(navFooter.textContent).toContain("Geräte & Regelung");
      expect(navFooter.textContent).toContain("3 / 4 aktiv");
      expect(navFooter.querySelector(".kc-chip.is-error")?.textContent).toContain("2 Störungen");
      expect(navFooter.querySelector(".kc-chip.is-warn")?.textContent).toContain("1 pausiert");
      navFooter.click();
      expect(pushedPaths.at(-1)).toBe("/kraut-control/bluetezelt-devices");

      // Single-fault / paused-only / 0-devices / unsafe-path variations via live subscription pushes.
      const subMock = createMockHass<StatusTelemetryPayload>({
        language: "en",
        subscribe: "manual",
        states: {
          "sensor.bluetezelt_controller_status": { state: "optimal", attributes: {} },
          "sensor.explicit_vpd": { state: "1.25" },
          "sensor.explicit_temp": { state: "24.2" },
          "sensor.explicit_rh": { state: "unavailable" },
        },
      });
      el.setConfig({
        entity: "sensor.bluetezelt_controller_status",
        growbox: "Blütezelt 1",
        show_telemetry: true,
        vpd_entity: "sensor.explicit_vpd",
        temp_entity: "sensor.explicit_temp",
        rh_entity: "sensor.explicit_rh",
        language: "en",
      });
      el.hass = subMock.hass;
      await settle(el);

      subMock.pushEvent(
        makeStatusTelemetryPayload({
          language: "en",
          devices_path: null,
          devices_nav: {
            total_count: 0,
            active_count: 0,
            paused_count: 0,
            fault_count: 1,
            path: "tent-devices",
          },
          actuators: [],
        }),
      );
      await settle(el);
      const zeroNav = root.querySelector('[data-telemetry="devices-nav"]');
      expect(zeroNav?.textContent).toContain("Climate sensors");
      expect(zeroNav?.querySelector(".kc-chip.is-error")?.textContent).toContain("1 fault");

      // Merged multi-device pill without devices_path falls back to first device more-info; null nav.path omits footer.
      subMock.pushEvent(
        makeStatusTelemetryPayload({
          language: "en",
          devices_path: null,
          devices_nav: {
            total_count: 4,
            active_count: 3,
            paused_count: 1,
            fault_count: 0,
            path: null,
          },
          actuators: [
            makeStatusActuatorChip({
              actuator_id: "fan.a",
              entity_id: "fan.a",
              role: "circulation_fan",
              role_label: "Circulation",
              name: "Fan A",
              actual_is_on: true,
              actual_label: "20%",
            }),
            makeStatusActuatorChip({
              actuator_id: "fan.b",
              entity_id: "fan.b",
              role: "circulation_fan",
              role_label: "Circulation",
              name: "Fan B",
              actual_is_on: true,
              actual_label: "20%",
            }),
          ],
        }),
      );
      await settle(el);
      expect(root.querySelector('[data-telemetry="devices-nav"]')).toBeNull();
      root.querySelector<HTMLButtonElement>('[data-actuator-count="2"]')?.click();
      expect(moreInfoIds).toContain("fan.a");

      // Paused-only devices_nav with valid path applies .is-warn icon class.
      subMock.pushEvent(
        makeStatusTelemetryPayload({
          language: "en",
          devices_nav: {
            total_count: 4,
            active_count: 3,
            paused_count: 1,
            fault_count: 0,
            path: "tent-devices",
          },
        }),
      );
      await settle(el);
      expect(root.querySelector(".st-devices-nav-icon.is-warn")).not.toBeNull();

      // Unsafe devices_nav.path suppresses footer row cleanly (fail-closed).
      subMock.pushEvent(
        makeStatusTelemetryPayload({
          language: "en",
          devices_nav: {
            total_count: 4,
            active_count: 4,
            paused_count: 0,
            fault_count: 0,
            path: "javascript:alert(1)",
          },
        }),
      );
      await settle(el);
      expect(root.querySelector('[data-telemetry="devices-nav"]')).toBeNull();

      // Localized HA error codes in German telemetry error box.
      const errEl = await mountCard(KrautControlStatusCard, {
        config: {
          entity: "sensor.err_status",
          growbox: "Err Tent",
          show_telemetry: true,
          language: "de",
        },
        hass: createMockHass({
          language: "de",
          states: { "sensor.err_status": { state: "optimal", attributes: {} } },
          callWS: async () => {
            throw { code: "unauthorized" };
          },
        }).hass,
      });
      expect(
        errEl.shadowRoot?.querySelector(".st-telemetry-error-msg")?.getAttribute("title"),
      ).toContain("Nicht autorisiert");
    } finally {
      window.removeEventListener("hass-more-info", onMoreInfo);
    }
  });

  it("renders Cockpit Konzept A attached hero conflict strip, embedded vs standalone actuators, and lung-room end chevron button", async () => {
    const moreInfoIds: string[] = [];
    const onMoreInfo = (ev: Event) => {
      const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
      if (detail?.entityId) moreInfoIds.push(detail.entityId);
    };
    const pushedPaths: string[] = [];
    const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
      pushedPaths.push(String(url ?? ""));
    });
    window.addEventListener("hass-more-info", onMoreInfo);
    try {
      const subMock = createMockHass<StatusTelemetryPayload>({
        language: "en",
        subscribe: "manual",
        states: {
          "sensor.cockpit_status": {
            state: "dehumidifying",
            attributes: {
              status_reason: "Balancing temperature and humidity",
              climate_conflict: "cooling_vs_humidity",
              climate_conflict_label: "Balance: Cooling ↔ Humidity",
              climate_conflict_detail: "Exhaust increased to shed both heat and moisture.",
            },
          },
        },
      });

      const el = await mountCard(KrautControlStatusCard, {
        config: {
          entity: "sensor.cockpit_status",
          growbox: "Cockpit Tent",
          show_telemetry: true,
          language: "en",
        },
        hass: subMock.hass,
      });
      subMock.pushEvent(
        makeStatusTelemetryPayload({
          language: "en",
          devices_nav: {
            total_count: 3,
            active_count: 2,
            paused_count: 0,
            fault_count: 0,
            path: "/kraut-control/cockpit-devices",
          },
          actuators: [
            makeStatusActuatorChip({
              actuator_id: "fan.exhaust",
              entity_id: "fan.exhaust",
              role: "exhaust_fan",
              role_label: "Exhaust",
              actual_is_on: true,
              actual_label: "45%",
            }),
            makeStatusActuatorChip({
              actuator_id: "light.grow",
              entity_id: "light.grow",
              role: "grow_light",
              role_label: "Light",
              actual_is_on: true,
              actual_label: "80%",
            }),
          ],
          lung_room: {
            room_name: "Basement",
            temp_c: 19.5,
            rh_pct: 46,
            moisture_delta_g_m3: 1.4,
            cooling_feasible: true,
            drying_feasible: true,
            navigation_path: "/kraut-control/lung-rooms",
            status_entity_id: "sensor.basement_status",
          },
        }),
      );
      await settle(el);
      const root = el.shadowRoot!;

      // 1) Attached conflict strip sits inside .st-hero.has-conflict and suppresses an otherwise-empty footer.
      const hero = root.querySelector(".st-hero.has-conflict");
      expect(hero).not.toBeNull();
      const conflictStrip = hero?.querySelector(
        '.st-conflict-strip[data-climate-conflict="cooling_vs_humidity"]',
      );
      expect(conflictStrip?.querySelector(".st-conflict-label")?.textContent).toBe(
        "Balance: Cooling ↔ Humidity",
      );
      expect(conflictStrip?.querySelector("kc-tooltip.st-conflict-tip")).not.toBeNull();
      expect(root.querySelector(".st-footer")).toBeNull();

      // 2) Actuators are embedded inside .st-devices-block.has-actuators with middot separators.
      const devicesBlock = root.querySelector(".st-devices-block.has-actuators");
      expect(devicesBlock).not.toBeNull();
      const embeddedActRow = devicesBlock?.querySelector(".st-actuators-row.is-embedded");
      expect(embeddedActRow).not.toBeNull();
      expect(embeddedActRow?.querySelectorAll(".st-act-sep")).toHaveLength(1);
      expect(embeddedActRow?.querySelectorAll(".st-act-chip")).toHaveLength(2);

      // 3) Lung-room row with feasibility tooltip renders clickable trailing .st-lung-end-btn navigating to lung_room path.
      const lungEndBtn = root.querySelector<HTMLElement>(".st-lung-wrap.has-tip .st-lung-end-btn");
      expect(lungEndBtn).not.toBeNull();
      lungEndBtn!.click();
      expect(pushedPaths.at(-1)).toBe("/kraut-control/lung-rooms");

      // 4) When lung_room_path is null (more-info fallback), .st-lung-end-btn opens more-info for lung room status entity,
      //    and removing devices_nav falls back to a standalone non-embedded .st-actuators-row.
      el.setConfig({
        entity: "sensor.cockpit_status",
        growbox: "Cockpit Tent",
        show_telemetry: true,
        lung_room_path: null,
        language: "en",
      });
      subMock.pushEvent(
        makeStatusTelemetryPayload({
          language: "en",
          devices_nav: undefined,
          actuators: [
            makeStatusActuatorChip({
              actuator_id: "fan.exhaust",
              entity_id: "fan.exhaust",
              role: "exhaust_fan",
              role_label: "Exhaust",
              actual_is_on: true,
              actual_label: "45%",
            }),
          ],
          lung_room: {
            room_name: "Basement",
            temp_c: 19.5,
            rh_pct: 46,
            moisture_delta_g_m3: 1.4,
            cooling_feasible: true,
            drying_feasible: true,
            navigation_path: null,
            status_entity_id: "sensor.basement_status",
          },
        }),
      );
      await settle(el);
      expect(root.querySelector(".st-devices-block")).toBeNull();
      const standaloneActRow = root.querySelector(".st-actuators-row");
      expect(standaloneActRow).not.toBeNull();
      expect(standaloneActRow?.classList.contains("is-embedded")).toBe(false);
      root.querySelector<HTMLElement>(".st-lung-end-btn")?.click();
      expect(moreInfoIds).toContain("sensor.basement_status");

      // 5) Conflict strip without detail omits tooltip, and coexists with footer when another chip (startup grace) is active.
      el.hass = {
        ...subMock.hass,
        states: {
          "sensor.cockpit_status": {
            state: "dehumidifying",
            attributes: {
              climate_conflict: "cooling_vs_humidity",
              climate_conflict_label: "Balance",
              climate_conflict_detail: "",
              startup_grace_active: true,
            },
          },
        },
      };
      await settle(el);
      expect(root.querySelector(".st-conflict-strip kc-tooltip")).toBeNull();
      const footer = root.querySelector(".st-footer");
      expect(footer).not.toBeNull();
      expect(footer?.querySelector("[data-climate-conflict]")).toBeNull();
      expect(footer?.querySelector('[data-startup-grace="true"]')).not.toBeNull();
    } finally {
      pushSpy.mockRestore();
      window.removeEventListener("hass-more-info", onMoreInfo);
    }
  });
});
