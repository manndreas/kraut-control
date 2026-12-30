import { html, render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import type { RoleGroupItem } from "../src/cards/actuators/helpers.ts";
import {
  type ActuatorRowRenderContext,
  type ActuatorsLabelFn,
  renderActuatorDeviceRow,
  renderActuatorRoleGroup,
  renderActuatorSensorsSection,
  renderActuatorsSkeleton,
} from "../src/cards/actuators/renderers.ts";
import { tCard } from "../src/cards/shared.ts";
import {
  ACTUATORS_CARD_I18N,
  type ActuatorsCardI18nKey,
} from "../src/generated/i18n/actuators_card.ts";
import type {
  ActuatorLimitKind,
  ActuatorOverviewDevice,
  ActuatorOverviewSensor,
} from "../src/types.ts";
import { makeActuatorDevice, makeActuatorSensor } from "./fixtures/payloads.ts";

const NOW_MS = Date.parse("2026-06-15T12:00:00.000Z");

function makeLbl(
  lang = "en",
  overrides: Partial<Record<ActuatorsCardI18nKey, string>> = {},
): ActuatorsLabelFn {
  return (key, params) => {
    if (Object.hasOwn(overrides, key)) {
      return overrides[key] ?? "";
    }
    return tCard(ACTUATORS_CARD_I18N, lang, key, params);
  };
}

function makeDevice(overrides: Partial<ActuatorOverviewDevice> = {}): ActuatorOverviewDevice {
  return makeActuatorDevice({
    actuator_id: "fan.exhaust_1",
    entity_id: "fan.exhaust_1",
    name: "Exhaust Fan",
    scope: "tent",
    scope_label: "Growbox",
    role: "exhaust_fan",
    role_label: "Exhaust fan",
    icon: "mdi:fan",
    actual_is_on: true,
    actual_label: "50%",
    is_unavailable: false,
    has_command: true,
    is_converged: true,
    target_turn_on: true,
    target_label: "50%",
    target_hint: null,
    priority: "P3",
    reason_key: "vpd_high",
    reason_label: "High VPD",
    control_state: "active",
    control_state_label: "Autopilot",
    excluded: false,
    excluded_until: null,
    manual_hold_until: null,
    power_w: 18,
    ...overrides,
  });
}

function makeCtx(overrides: Partial<ActuatorRowRenderContext> = {}): ActuatorRowRenderContext {
  const lang = overrides.lang ?? "en";
  return {
    lang,
    serverNowMs: NOW_MS,
    canControl: true,
    resumingAll: false,
    busyIds: new Set<string>(),
    pendingMenu: null,
    entryId: "entry_1",
    fieldGuidePath: "/kraut-control/field-guide",
    lbl: makeLbl(lang),
    onOpenMoreInfo: vi.fn(),
    onSetExclusion: vi.fn(),
    onToggleMenu: vi.fn(),
    onCancelMenu: vi.fn(),
    ...overrides,
  };
}

function renderTemplate(tpl: TemplateResult): HTMLDivElement {
  const host = document.createElement("div");
  render(tpl, host);
  return host;
}

describe("actuators/renderers numeric and prototype guards", () => {
  it("guards dev.power_w against non-finite values and preserves unit spacing", () => {
    for (const invalidPower of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      undefined,
      "12.4" as unknown as number,
    ]) {
      const host = renderTemplate(
        renderActuatorDeviceRow(makeDevice({ power_w: invalidPower }), makeCtx()),
      );
      const cell = host.querySelector<HTMLElement>(".ac-power-cell");
      expect(cell?.classList.contains("is-empty")).toBe(true);
      expect(cell?.textContent?.trim()).toBe("—");
    }

    const negZeroHost = renderTemplate(
      renderActuatorDeviceRow(makeDevice({ power_w: -0 }), makeCtx({ lang: "en" })),
    );
    expect(negZeroHost.querySelector(".ac-power-cell")?.classList.contains("is-empty")).toBe(false);
    expect(negZeroHost.querySelector(".ac-power-cell")?.textContent?.trim()).toBe("0 W");

    const enHost = renderTemplate(
      renderActuatorDeviceRow(makeDevice({ power_w: 12.4 }), makeCtx({ lang: "en" })),
    );
    expect(enHost.querySelector(".ac-power-cell")?.textContent?.trim()).toBe("12.4 W");

    const deHost = renderTemplate(
      renderActuatorDeviceRow(makeDevice({ power_w: 12.4 }), makeCtx({ lang: "de" })),
    );
    expect(deHost.querySelector(".ac-power-cell")?.textContent?.trim()).toBe("12,4 W");
  });

  it("omits limit chip for non-finite limit percentages and clamps out-of-range values", () => {
    const invalidLimits: Array<ActuatorOverviewDevice["limit"]> = [
      null,
      undefined,
      { kind: "user_max", applied_pct: Number.NaN, unconstrained_pct: 80 },
      { kind: "user_max", applied_pct: Number.POSITIVE_INFINITY, unconstrained_pct: 80 },
      { kind: "user_max", applied_pct: 60, unconstrained_pct: Number.NaN },
      { kind: "user_max", applied_pct: 60, unconstrained_pct: Number.NEGATIVE_INFINITY },
      {
        kind: "user_max",
        applied_pct: "60" as unknown as number,
        unconstrained_pct: 80,
      },
    ];
    for (const limit of invalidLimits) {
      const host = renderTemplate(renderActuatorDeviceRow(makeDevice({ limit }), makeCtx()));
      expect(host.querySelector(".ac-limit-wrap")).toBeNull();
    }

    const clampedHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          limit: {
            kind: "user_max",
            applied_pct: -5,
            unconstrained_pct: 125,
            safety_purge_capped: false,
          },
        }),
        makeCtx(),
      ),
    );
    const chip = clampedHost.querySelector<HTMLElement>(".ac-limit-chip");
    expect(chip?.textContent).toContain("Limited: max 0%");
    const tip = clampedHost.querySelector<HTMLElement & { text?: string }>(".ac-val-tip");
    expect(tip?.text).toContain("100%");
    expect(tip?.text).toContain("0%");
  });

  it("protects limit-kind lookup from Object.prototype keys and supports all known limit kinds", () => {
    for (const protoKind of [
      "__proto__",
      "constructor",
      "toString",
      "valueOf",
      "hasOwnProperty",
      "",
      "   ",
    ]) {
      const host = renderTemplate(
        renderActuatorDeviceRow(
          makeDevice({
            limit: {
              kind: protoKind as ActuatorLimitKind,
              applied_pct: 40,
              unconstrained_pct: 80,
            },
          }),
          makeCtx(),
        ),
      );
      const wrap = host.querySelector<HTMLElement>(".ac-limit-wrap");
      expect(wrap).not.toBeNull();
      expect(wrap?.querySelector(".ac-limit-chip")?.textContent).toContain("Limited: max 40%");
      if (protoKind.trim() === "") {
        expect(wrap?.hasAttribute("data-limit-kind")).toBe(false);
      } else {
        expect(wrap?.getAttribute("data-limit-kind")).toBe(protoKind);
      }
    }

    const allKinds: ReadonlyArray<[ActuatorLimitKind, string]> = [
      ["user_max", "Limited: max 55%"],
      ["user_min", "Limited: min 55%"],
      ["quiet_hours", "Limited: quiet 55%"],
      ["drying_cap", "Limited: drying 55%"],
      ["lung_room_cap", "Limited: room 55%"],
      ["light_max", "Limited: max 55%"],
      ["light_min_dim", "Limited: min dim 55%"],
    ];
    for (const [kind, expectedText] of allKinds) {
      const host = renderTemplate(
        renderActuatorDeviceRow(
          makeDevice({
            limit: { kind, applied_pct: 55, unconstrained_pct: 90 },
          }),
          makeCtx(),
        ),
      );
      expect(host.querySelector(".ac-limit-chip")?.textContent).toContain(expectedText);
    }
  });
});

describe("actuators/renderers exclusion, hold, and role-group alignment", () => {
  it("treats control_state='excluded' identically to excluded=true and guards invalid timestamps", () => {
    const timedHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          excluded: false,
          control_state: "excluded",
          excluded_until: "2026-06-15T12:25:00.000Z",
        }),
        makeCtx(),
      ),
    );
    expect(timedHost.querySelector(".ac-row")?.classList.contains("is-excluded")).toBe(true);
    expect(timedHost.querySelector(".ac-ctrl-pill")?.textContent).toContain("25 min");
    expect(timedHost.querySelector(".ac-extend-btn")).not.toBeNull();
    expect(timedHost.querySelector(".ac-resume-btn")).not.toBeNull();
    expect(timedHost.querySelector(".ac-pause-btn")).toBeNull();

    // Non-finite serverNowMs keeps a valid timed pause labeled as expiring (< 1 min).
    const nanNowHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          excluded: true,
          control_state: "excluded",
          excluded_until: "2026-06-15T12:25:00.000Z",
        }),
        makeCtx({ serverNowMs: Number.NaN }),
      ),
    );
    expect(nanNowHost.querySelector(".ac-ctrl-pill")?.textContent).toContain("< 1 min");

    // Whitespace or malformed excluded_until renders indefinite pill AND hides Extend (+).
    for (const badUntil of ["   ", "not-a-date", null]) {
      const indefHost = renderTemplate(
        renderActuatorDeviceRow(
          makeDevice({
            excluded: false,
            control_state: "excluded",
            excluded_until: badUntil,
          }),
          makeCtx(),
        ),
      );
      expect(indefHost.querySelector(".ac-ctrl-pill")?.textContent).toContain("Paused · Manual");
      expect(indefHost.querySelector(".ac-extend-btn")).toBeNull();
      expect(indefHost.querySelector(".ac-resume-btn")).not.toBeNull();
    }
  });

  it("handles timed, expired, invalid, and blank-label manual holds cleanly", () => {
    const futureHold = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          control_state: "manual_hold",
          manual_hold_until: "2026-06-15T12:15:00.000Z",
        }),
        makeCtx(),
      ),
    );
    expect(futureHold.querySelector(".ac-row")?.classList.contains("is-hold")).toBe(true);
    expect(futureHold.querySelector(".ac-ctrl-pill")?.textContent).toContain("Hold · 15 min");
    expect(futureHold.querySelector(".ac-extend-btn")).not.toBeNull();

    const expiredHold = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          control_state: "manual_hold",
          manual_hold_until: "2026-06-15T11:59:00.000Z",
        }),
        makeCtx(),
      ),
    );
    expect(expiredHold.querySelector(".ac-ctrl-pill")?.textContent).toContain("Hold · < 1 min");

    const fallbackLabelHold = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          control_state: "manual_hold",
          control_state_label: "   ",
          manual_hold_until: "invalid-ts",
        }),
        makeCtx(),
      ),
    );
    expect(fallbackLabelHold.querySelector(".ac-ctrl-pill")?.textContent).toContain("manual_hold");
  });

  it("aligns role-group allPaused with control_state='excluded', handles empty groups, and normalizes blank headers", () => {
    const pausedGroup: RoleGroupItem = {
      kind: "group",
      role: "circulation_fan",
      roleLabel: "Circulation fan",
      icon: "mdi:weather-windy",
      devices: [
        makeDevice({
          actuator_id: "fan.c1",
          entity_id: "fan.c1",
          excluded: false,
          control_state: "excluded",
          actual_is_on: false,
        }),
        makeDevice({
          actuator_id: "fan.c2",
          entity_id: "fan.c2",
          excluded: false,
          control_state: "manual_hold",
          actual_is_on: false,
        }),
      ],
      sharedReason: "Canopy airflow",
      sharedPriority: "P3",
    };
    const pausedHost = renderTemplate(renderActuatorRoleGroup(pausedGroup, makeCtx()));
    expect(
      pausedHost.querySelector(".ac-group-head .ac-icon-wrap")?.classList.contains("is-paused"),
    ).toBe(true);
    expect(pausedHost.querySelector(".ac-group-reason")?.textContent).toBe("Canopy airflow");
    expect(pausedHost.querySelector(".ac-group-prio kc-priority-badge")).not.toBeNull();

    // Empty devices array must NOT report allPaused (vacuous .every() guard) and blank metadata normalizes.
    const emptyGroup: RoleGroupItem = {
      kind: "group",
      role: "   ",
      roleLabel: "   ",
      icon: "   ",
      devices: [],
      sharedReason: "   ",
      sharedPriority: "   ",
    };
    const emptyHost = renderTemplate(renderActuatorRoleGroup(emptyGroup, makeCtx()));
    const groupEl = emptyHost.querySelector<HTMLElement>(".ac-group");
    expect(groupEl?.hasAttribute("data-role-group")).toBe(false);
    const iconWrap = emptyHost.querySelector<HTMLElement>(".ac-group-head .ac-icon-wrap");
    expect(iconWrap?.classList.contains("is-paused")).toBe(false);
    expect(iconWrap?.classList.contains("is-off")).toBe(true);
    expect(iconWrap?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:cog-outline");
    expect(emptyHost.querySelector(".ac-group-reason")).toBeNull();
    expect(emptyHost.querySelector(".ac-group-prio")).toBeNull();
  });

  it("handles subrow shared-reason/priority suppression and fault override cleanly", () => {
    const activeSub = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({ actual_is_on: true, priority: "P3", reason_label: "Shared reason" }),
        makeCtx(),
        { isSubrow: true, hideSharedReason: true, hideSharedPrio: true },
      ),
    );
    expect(activeSub.querySelector(".ac-icon-wrap")).toBeNull();
    expect(activeSub.querySelector(".ac-sub")).toBeNull();
    expect(activeSub.querySelector(".ac-prio-cell")?.textContent?.trim()).toBe("");
    expect(activeSub.querySelector(".ac-reason-cell span")).toBeNull();

    const faultSub = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          is_unavailable: true,
          control_state: "unavailable",
          priority: "P1",
          reason_label: "Hardware offline",
        }),
        makeCtx(),
        { isSubrow: true, hideSharedReason: true, hideSharedPrio: true },
      ),
    );
    expect(faultSub.querySelector(".ac-prio-cell kc-priority-badge")).not.toBeNull();
    expect(faultSub.querySelector(".ac-reason-cell")?.textContent).toContain("Hardware offline");

    // Blank reason_label never emits an empty span inside .ac-reason-cell; blank role_label omits .ac-sub.
    const blankTextHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({ reason_label: "   ", role_label: "   ", icon: "   " }),
        makeCtx(),
      ),
    );
    expect(blankTextHost.querySelector(".ac-reason-cell span")).toBeNull();
    expect(blankTextHost.querySelector(".ac-sub")).toBeNull();
    expect(blankTextHost.querySelector(".ac-icon-wrap ha-icon")?.getAttribute("icon")).toBe(
      "mdi:cog-outline",
    );
  });
});

describe("actuators/renderers HTML5, WAI-ARIA, WCAG 2.5.3, and menu invariants", () => {
  it("enforces valid button content, decorative icon aria-hidden, and WCAG 2.5.3 Label-in-Name on chip buttons", () => {
    const onOpenMoreInfo = vi.fn();
    const onOpenLimitedSettings = vi.fn();
    const onOpenSetupGuide = vi.fn();

    // 1) Setting-backed limit button + at_capacity guide button + fault divergence
    const host = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          name: "Main Exhaust",
          actual_label: "30%",
          target_label: "80%",
          is_converged: false,
          control_state: "mode_conflict",
          limit: {
            kind: "user_max",
            applied_pct: 60,
            unconstrained_pct: 95,
            safety_purge_capped: true,
            setting_entity_id: "  number.exhaust_max  ",
          },
          capacity_state: "at_capacity",
        }),
        makeCtx({ onOpenMoreInfo, onOpenLimitedSettings, onOpenSetupGuide }),
      ),
    );

    // No <div>, [role="heading"], or <kc-tooltip> inside any <button>.
    for (const btn of host.querySelectorAll("button")) {
      expect(btn.querySelector("div")).toBeNull();
      expect(btn.querySelector('[role="heading"]')).toBeNull();
      expect(btn.querySelector("kc-tooltip")).toBeNull();
    }
    // Every decorative <ha-icon> carries aria-hidden="true".
    const icons = host.querySelectorAll("ha-icon");
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect(icon.getAttribute("aria-hidden")).toBe("true");
    }

    // WCAG 2.5.3: limit and capacity buttons start aria-label with exact visible text and scope by device.
    const limBtn = host.querySelector<HTMLButtonElement>(".ac-limit-wrap button.ac-limit-chip");
    expect(limBtn?.textContent?.trim()).toBe("Limited: max 60%");
    expect(limBtn?.getAttribute("aria-label")).toBe("Limited: max 60%: Main Exhaust");
    expect(limBtn?.getAttribute("title")).toBe("Open setting · number.exhaust_max");
    limBtn?.click();
    expect(onOpenMoreInfo).toHaveBeenCalledWith("number.exhaust_max");

    const capBtn = host.querySelector<HTMLButtonElement>('[data-capacity-guide="true"]');
    expect(capBtn?.textContent?.trim()).toBe("At capacity");
    expect(capBtn?.getAttribute("aria-label")).toBe("At capacity: Main Exhaust");
    expect(capBtn?.getAttribute("title")).toBe("Check setup in Field Guide");
    capBtn?.click();
    expect(onOpenSetupGuide).toHaveBeenCalledTimes(1);

    // Divergence pair carries role="group", non-empty aria-label, and device-scoped tooltip label.
    const divPair = host.querySelector<HTMLElement>(".ac-status-pair");
    expect(divPair?.getAttribute("role")).toBe("group");
    expect(divPair?.dataset.divergence).toBe("fault");
    const divTip = divPair?.querySelector<HTMLElement & { label?: string }>("kc-tooltip");
    expect(divTip?.label).toBe("Actual and target state: Main Exhaust");

    // 2) Whitespace-only setting_entity_id falls through cleanly to onOpenLimitedSettings.
    const settingsHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          name: "Intake Fan",
          limit: {
            kind: "quiet_hours",
            applied_pct: 35,
            unconstrained_pct: 70,
            setting_entity_id: "   ",
          },
          capacity_state: "idle_overshoot",
        }),
        makeCtx({ onOpenLimitedSettings, onOpenSetupGuide }),
      ),
    );
    const settingsBtn = settingsHost.querySelector<HTMLButtonElement>(
      '[data-limit-settings="true"]',
    );
    expect(settingsBtn?.textContent?.trim()).toBe("Limited: quiet 35%");
    expect(settingsBtn?.getAttribute("aria-label")).toBe("Limited: quiet 35%: Intake Fan");
    settingsBtn?.click();
    expect(onOpenLimitedSettings).toHaveBeenCalledTimes(1);
    // idle_overshoot stays a static span even when onOpenSetupGuide is supplied.
    expect(settingsHost.querySelector('[data-capacity-guide="true"]')).toBeNull();
    expect(
      settingsHost.querySelector('.ac-capacity-wrap[data-capacity-state="idle_overshoot"] span'),
    ).not.toBeNull();
  });

  it("never emits empty title/aria-label attributes and disables entity-less identity/action controls", () => {
    const blankLbl = makeLbl("en", {
      open_details: "   ",
      limit_open_setting: "   ",
      open_settings_title: "   ",
      capacity_open_guide: "   ",
      pause_btn: "   ",
      resume_btn: "   ",
      extend_btn: "   ",
      status_ramping_tip: "   ",
    });

    // Blank entity ID disables .ac-ident and row actions, omits title & drill icon, omits redundant button aria-label.
    const entitylessHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "   ",
          entity_id: "   ",
          name: "   ",
          limit: { kind: "user_max", applied_pct: 50, unconstrained_pct: 80 },
          capacity_state: "at_capacity",
        }),
        makeCtx({
          lbl: blankLbl,
          onOpenLimitedSettings: vi.fn(),
          onOpenSetupGuide: vi.fn(),
        }),
      ),
    );
    const identBtn = entitylessHost.querySelector<HTMLButtonElement>(".ac-ident");
    expect(identBtn?.disabled).toBe(true);
    expect(identBtn?.hasAttribute("title")).toBe(false);
    expect(identBtn?.querySelector(".ac-drill-icon")).toBeNull();
    expect(entitylessHost.querySelector(".ac-row")?.hasAttribute("data-actuator-id")).toBe(false);

    const limSettingsBtn = entitylessHost.querySelector<HTMLButtonElement>(
      '[data-limit-settings="true"]',
    );
    expect(limSettingsBtn?.hasAttribute("title")).toBe(false);
    expect(limSettingsBtn?.hasAttribute("aria-label")).toBe(false);

    const capGuideBtn = entitylessHost.querySelector<HTMLButtonElement>(
      '[data-capacity-guide="true"]',
    );
    expect(capGuideBtn?.hasAttribute("title")).toBe(false);
    expect(capGuideBtn?.hasAttribute("aria-label")).toBe(false);

    const pauseBtn = entitylessHost.querySelector<HTMLButtonElement>(".ac-pause-btn");
    expect(pauseBtn?.disabled).toBe(true);
    expect(pauseBtn?.hasAttribute("title")).toBe(false);
    expect(pauseBtn?.hasAttribute("aria-label")).toBe(false);

    // Valid entity with blank prefix titles falls back to raw entity_id without empty separator.
    const validEntityBlankPrefixHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "fan.blank_prefix",
          entity_id: "fan.blank_prefix",
          name: "",
          actual_label: "20%",
          target_label: "60%",
          is_converged: false,
          limit: {
            kind: "user_max",
            applied_pct: 60,
            unconstrained_pct: 90,
            setting_entity_id: "number.cap_1",
          },
        }),
        makeCtx({
          lbl: blankLbl,
          pendingMenu: { id: "fan.blank_prefix", mode: "pause" },
        }),
      ),
    );
    expect(validEntityBlankPrefixHost.querySelector(".ac-ident")?.getAttribute("title")).toBe(
      "fan.blank_prefix",
    );
    expect(
      validEntityBlankPrefixHost
        .querySelector(".ac-limit-wrap button.ac-limit-chip")
        ?.getAttribute("title"),
    ).toBe("number.cap_1");
    expect(
      validEntityBlankPrefixHost.querySelector(".ac-status-pair")?.hasAttribute("aria-label"),
    ).toBe(false);
    // Blank pause label + valid name (entity fallback) still names the menu region cleanly.
    expect(validEntityBlankPrefixHost.querySelector(".ac-menu")?.getAttribute("aria-label")).toBe(
      "fan.blank_prefix",
    );

    // Blank action labels on a paused/extendable device omit empty title="" and aria-label="".
    const pausedBlankHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "   ",
          entity_id: "   ",
          name: "   ",
          excluded: true,
          control_state: "excluded",
          excluded_until: "2026-06-15T13:00:00.000Z",
        }),
        makeCtx({ lbl: blankLbl }),
      ),
    );
    for (const selector of [".ac-extend-btn", ".ac-resume-btn"]) {
      const btn = pausedBlankHost.querySelector<HTMLButtonElement>(selector);
      expect(btn?.hasAttribute("title")).toBe(false);
      expect(btn?.hasAttribute("aria-label")).toBe(false);
    }
  });

  it("sets aria-busy only during active mutations and keeps disclosure ARIA strictly matched", () => {
    const onToggleMenu = vi.fn();
    const onSetExclusion = vi.fn();
    const onCancelMenu = vi.fn();

    // Disabled because !canControl (not busy) -> disabled=true, no aria-busy.
    const readonlyHost = renderTemplate(
      renderActuatorDeviceRow(makeDevice(), makeCtx({ canControl: false })),
    );
    const roPause = readonlyHost.querySelector<HTMLButtonElement>(".ac-pause-btn");
    expect(roPause?.disabled).toBe(true);
    expect(roPause?.hasAttribute("aria-busy")).toBe(false);
    expect(roPause?.hasAttribute("aria-haspopup")).toBe(false);
    expect(roPause?.getAttribute("aria-expanded")).toBe("false");
    expect(roPause?.hasAttribute("aria-controls")).toBe(false);

    // Busy via busyIds -> aria-busy="true" on pause button and preset buttons, not on Cancel.
    const busyPauseHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({ actuator_id: "fan.busy", entity_id: "fan.busy" }),
        makeCtx({
          busyIds: new Set(["fan.busy"]),
          pendingMenu: { id: "fan.busy", mode: "pause" },
          onCancelMenu,
        }),
      ),
    );
    const busyPauseBtn = busyPauseHost.querySelector<HTMLButtonElement>(".ac-pause-btn");
    expect(busyPauseBtn?.disabled).toBe(true);
    expect(busyPauseBtn?.getAttribute("aria-busy")).toBe("true");
    expect(busyPauseBtn?.getAttribute("aria-expanded")).toBe("true");
    const menuEl = busyPauseHost.querySelector<HTMLElement>(".ac-menu");
    expect(menuEl?.id).toBe(busyPauseBtn?.getAttribute("aria-controls"));
    const presetBtns = Array.from(
      busyPauseHost.querySelectorAll<HTMLButtonElement>(".ac-menu-btn:not(.is-cancel)"),
    );
    expect(presetBtns).toHaveLength(4);
    for (const btn of presetBtns) {
      expect(btn.disabled).toBe(true);
      expect(btn.getAttribute("aria-busy")).toBe("true");
    }
    const cancelBtn = busyPauseHost.querySelector<HTMLButtonElement>(".ac-menu-btn.is-cancel");
    expect(cancelBtn?.disabled).toBe(false);
    expect(cancelBtn?.hasAttribute("aria-busy")).toBe(false);
    cancelBtn?.click();
    expect(onCancelMenu).toHaveBeenCalledTimes(1);

    // Busy via resumingAll on a paused device -> aria-busy="true" on Extend and Resume.
    const resumingHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "fan.paused",
          entity_id: "fan.paused",
          excluded: true,
          control_state: "excluded",
          excluded_until: "2026-06-15T13:00:00.000Z",
        }),
        makeCtx({ resumingAll: true }),
      ),
    );
    expect(resumingHost.querySelector(".ac-extend-btn")?.getAttribute("aria-busy")).toBe("true");
    expect(resumingHost.querySelector(".ac-resume-btn")?.getAttribute("aria-busy")).toBe("true");

    // Mismatched pendingMenu modes never mount an orphan .ac-menu without its trigger button.
    const wrongModeOnActive = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({ actuator_id: "fan.a", entity_id: "fan.a" }),
        makeCtx({ pendingMenu: { id: "fan.a", mode: "extend" } }),
      ),
    );
    expect(wrongModeOnActive.querySelector(".ac-menu")).toBeNull();
    expect(wrongModeOnActive.querySelector(".ac-pause-btn")?.getAttribute("aria-expanded")).toBe(
      "false",
    );

    const wrongModeOnPaused = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "fan.b",
          entity_id: "fan.b",
          excluded: true,
          control_state: "excluded",
          excluded_until: "2026-06-15T13:00:00.000Z",
        }),
        makeCtx({ pendingMenu: { id: "fan.b", mode: "pause" } }),
      ),
    );
    expect(wrongModeOnPaused.querySelector(".ac-menu")).toBeNull();
    expect(wrongModeOnPaused.querySelector(".ac-extend-btn")?.getAttribute("aria-expanded")).toBe(
      "false",
    );

    const extendOnIndef = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "fan.c",
          entity_id: "fan.c",
          excluded: true,
          control_state: "excluded",
          excluded_until: null,
        }),
        makeCtx({ pendingMenu: { id: "fan.c", mode: "extend" } }),
      ),
    );
    expect(extendOnIndef.querySelector(".ac-menu")).toBeNull();

    // Collision-free menu IDs across punctuation variants (`fan.a` vs `fan:a` vs `fan_a`).
    const ids = ["fan.a", "fan:a", "fan_a"].map((id) => {
      const h = renderTemplate(
        renderActuatorDeviceRow(
          makeDevice({ actuator_id: id, entity_id: "fan.a" }),
          makeCtx({ pendingMenu: { id, mode: "pause" } }),
        ),
      );
      return h.querySelector<HTMLElement>(".ac-menu")?.id ?? "";
    });
    expect(new Set(ids).size).toBe(3);

    // Extend menu passes extend=true for timed presets and extend=false for indefinite preset.
    const extendDev = makeDevice({
      actuator_id: "fan.ext",
      entity_id: "fan.ext",
      excluded: true,
      control_state: "excluded",
      excluded_until: "2026-06-15T13:00:00.000Z",
    });
    const extendHost = renderTemplate(
      renderActuatorDeviceRow(
        extendDev,
        makeCtx({
          pendingMenu: { id: "fan.ext", mode: "extend" },
          onToggleMenu,
          onSetExclusion,
        }),
      ),
    );
    const extBtn = extendHost.querySelector<HTMLButtonElement>(".ac-extend-btn");
    expect(extBtn?.getAttribute("aria-expanded")).toBe("true");
    expect(extBtn?.getAttribute("aria-controls")).toBe(
      extendHost.querySelector<HTMLElement>(".ac-menu")?.id,
    );
    extBtn?.click();
    expect(onToggleMenu).toHaveBeenCalledWith("fan.ext", "extend");

    const extPresets = Array.from(
      extendHost.querySelectorAll<HTMLButtonElement>(".ac-menu-btn:not(.is-cancel)"),
    );
    extPresets[0].click();
    extPresets[3].click();
    expect(onSetExclusion).toHaveBeenNthCalledWith(1, extendDev, true, 30, true, {
      showExtendedToast: true,
      restoreFocusRowId: "fan.ext",
    });
    expect(onSetExclusion).toHaveBeenNthCalledWith(2, extendDev, true, undefined, false, {
      showExtendedToast: true,
      restoreFocusRowId: "fan.ext",
    });

    // Blank action label with valid entity fallback still names the menu region without trailing colon.
    const blankMenuHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "fan.nameless",
          entity_id: "fan.nameless",
          name: "",
        }),
        makeCtx({
          lbl: makeLbl("en", { pause_btn: "   ", extend_btn: "   " }),
          pendingMenu: { id: "fan.nameless", mode: "pause" },
        }),
      ),
    );
    expect(blankMenuHost.querySelector(".ac-menu")?.getAttribute("aria-label")).toBe(
      "fan.nameless",
    );
  });

  it("preserves special characters and $-substitution tokens verbatim without corruption", () => {
    const trickyName = "Fan $& $$ $1 $' $` <b>Test</b>";
    const trickyHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          name: trickyName,
          actual_label: "10% $&",
          target_label: "50% $$",
          is_converged: false,
          reason_label: "Reason $& $1",
        }),
        makeCtx(),
      ),
    );
    expect(trickyHost.querySelector(".ac-name")?.textContent).toBe(trickyName);
    expect(trickyHost.querySelector("b")).toBeNull();
    expect(trickyHost.querySelector(".ac-val-actual")?.textContent).toBe("10% $&");
    expect(trickyHost.querySelector(".ac-status-pair")?.getAttribute("aria-label")).toContain(
      "10% $&",
    );
    expect(trickyHost.querySelector(".ac-status-pair")?.getAttribute("aria-label")).toContain(
      "50% $$",
    );
    expect(trickyHost.querySelector(".ac-pause-btn")?.getAttribute("aria-label")).toBe(
      `Pause: ${trickyName}`,
    );
  });
});

describe("actuators/renderers sensors section and loading skeleton", () => {
  it("validates sensor placements, handles stale/unavailable faults, and disables blank-entity rows", () => {
    const onOpenMoreInfo = vi.fn();
    const sensors: ActuatorOverviewSensor[] = [
      {
        entity_id: "  sensor.canopy_rh  ",
        name: "Canopy RH $&",
        metric: "rh",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value_label: "58%",
        is_unavailable: false,
        is_stale: true,
      },
      {
        entity_id: "   ",
        name: "   ",
        metric: "temp",
        placement: "canopy evil-class" as ActuatorOverviewSensor["placement"],
        placement_label: "   ",
        is_control: false,
        value_label: "   ",
        is_unavailable: false,
        is_stale: false,
      },
      {
        entity_id: "sensor.upper_t",
        name: "   ",
        metric: "temp",
        placement: "   " as ActuatorOverviewSensor["placement"],
        placement_label: "   ",
        is_control: true,
        value_label: "25.1 °C",
        is_unavailable: false,
        is_stale: false,
      },
    ];

    const host = renderTemplate(
      renderActuatorSensorsSection(sensors, true, makeLbl("en"), onOpenMoreInfo),
    );

    const section = host.querySelector<HTMLElement>(".ac-sensors-section");
    expect(section?.classList.contains("is-sensors-only")).toBe(true);

    // 1) Stale RH probe renders fault pill, alert icon, valid placement class, and dispatches trimmed entity_id.
    const rhRow = host.querySelector<HTMLElement>('[data-sensor-id="sensor.canopy_rh"]');
    expect(rhRow?.querySelector(".ac-icon-wrap")?.classList.contains("is-fault")).toBe(true);
    expect(rhRow?.querySelector(".ac-sensor-val")?.classList.contains("is-fault")).toBe(true);
    expect(rhRow?.querySelector(".ac-sensor-val ha-icon")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(rhRow?.querySelector(".ac-placement-chip")?.classList.contains("is-canopy")).toBe(true);
    const rhBtn = rhRow?.querySelector<HTMLButtonElement>(".ac-name-btn");
    expect(rhBtn?.textContent).toContain("Canopy RH $&");
    expect(rhBtn?.getAttribute("title")).toBe("Open details · sensor.canopy_rh");
    rhBtn?.click();
    expect(onOpenMoreInfo).toHaveBeenCalledWith("sensor.canopy_rh");

    // 2) Blank entity_id disables .ac-name-btn, omits title/drill-icon, rejects unvalidated placement class, uses "—" value.
    const rows = host.querySelectorAll<HTMLElement>(".ac-sensor-row");
    const badRow = rows[1];
    expect(badRow.hasAttribute("data-sensor-id")).toBe(false);
    expect(badRow.classList.contains("is-monitor")).toBe(true);
    const badBtn = badRow.querySelector<HTMLButtonElement>(".ac-name-btn");
    expect(badBtn?.disabled).toBe(true);
    expect(badBtn?.hasAttribute("title")).toBe(false);
    expect(badBtn?.querySelector(".ac-drill-icon")).toBeNull();
    const badChip = badRow.querySelector<HTMLElement>(".ac-placement-chip");
    expect(badChip?.classList.contains("evil-class")).toBe(false);
    expect(badChip?.textContent?.trim()).toBe("canopy evil-class");
    expect(badRow.querySelector(".ac-sensor-val")?.textContent?.trim()).toBe("—");

    // 3) Blank sensor name falls back to sensor entity_id; blank placement & label omit data-placement and chip.
    const upperRow = rows[2];
    expect(upperRow.hasAttribute("data-placement")).toBe(false);
    expect(upperRow.querySelector(".ac-placement-chip")).toBeNull();
    expect(upperRow.querySelector(".ac-name")?.textContent).toBe("sensor.upper_t");
    expect(upperRow.querySelector("[data-sensor-implausible]")).toBeNull();
  });

  it("renders implausible sensor badge, reason fallbacks, calibration coexistence, and blank-entity guards", () => {
    const onOpenMoreInfo = vi.fn();
    const sensors: ActuatorOverviewSensor[] = [
      {
        entity_id: "sensor.canopy_rh",
        name: "Canopy RH",
        metric: "rh",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value_label: "97%",
        raw_value_label: "100%",
        calibration_offset_label: "−3.0%",
        calibrated_at: "2026-01-15",
        is_unavailable: false,
        is_stale: false,
        is_implausible: true,
        plausibility_reason: "saturated_rh",
        plausibility_reason_label: "Saturated RH (stuck near 100%)",
      },
      {
        entity_id: "sensor.probe_flat",
        name: "Canopy Temp",
        metric: "temp",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value_label: "25.0 °C",
        is_unavailable: false,
        is_stale: false,
        is_implausible: true,
        plausibility_reason: "flatline",
        plausibility_reason_label: "   ",
      },
      {
        entity_id: "   ",
        name: "   ",
        metric: "rh",
        placement: "lower",
        placement_label: "Lower",
        is_control: true,
        value_label: "82%",
        is_unavailable: false,
        is_stale: false,
        is_implausible: true,
        plausibility_reason: null,
        plausibility_reason_label: null,
      },
      {
        entity_id: "sensor.healthy_t",
        name: "Healthy Temp",
        metric: "temp",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value_label: "24.2 °C",
        is_unavailable: false,
        is_stale: false,
        is_implausible: false,
      },
    ];

    const host = renderTemplate(
      renderActuatorSensorsSection(sensors, false, makeLbl("de"), onOpenMoreInfo),
    );
    const rows = host.querySelectorAll<HTMLElement>(".ac-sensor-row");
    expect(rows).toHaveLength(4);

    // 1) Calibrated + saturated RH shows both calibration and implausible pills + fault value chip.
    const satRow = rows[0];
    expect(satRow.querySelector(".ac-icon-wrap")?.classList.contains("is-fault")).toBe(true);
    expect(satRow.querySelector(".ac-sensor-val")?.classList.contains("is-fault")).toBe(true);
    expect(satRow.querySelector('[data-sensor-cal="sensor.canopy_rh"]')).not.toBeNull();
    const satChip = satRow.querySelector<HTMLElement>(
      '[data-sensor-implausible="sensor.canopy_rh"]',
    );
    expect(satChip?.classList.contains("ac-implausible-chip")).toBe(true);
    expect(satChip?.querySelector("span")?.textContent?.trim()).toBe("Unplausibel");
    expect(satChip?.querySelector("ha-icon")?.getAttribute("aria-hidden")).toBe("true");
    const satTip = satChip?.querySelector<HTMLElement & { text?: string; label?: string }>(
      "kc-tooltip",
    );
    expect(satTip?.text).toBe("Von Regelung ausgeschlossen: Saturated RH (stuck near 100%)");
    expect(satTip?.label).toBe("Unplausibel: Canopy RH");

    // 2) Whitespace-only plausibility_reason_label falls back to plausibility_reason.
    const flatChip = rows[1].querySelector<HTMLElement>(
      '[data-sensor-implausible="sensor.probe_flat"]',
    );
    const flatTip = flatChip?.querySelector<HTMLElement & { text?: string; label?: string }>(
      "kc-tooltip",
    );
    expect(flatTip?.text).toBe("Von Regelung ausgeschlossen: flatline");
    expect(flatTip?.label).toBe("Unplausibel: Canopy Temp");

    // 3) Blank entity_id omits data-sensor-implausible attribute and falls back to badge text in tooltip.
    const blankChip = rows[2].querySelector<HTMLElement>(".ac-implausible-chip");
    expect(blankChip?.hasAttribute("data-sensor-implausible")).toBe(false);
    const blankTip = blankChip?.querySelector<HTMLElement & { text?: string; label?: string }>(
      "kc-tooltip",
    );
    expect(blankTip?.text).toBe("Von Regelung ausgeschlossen: Unplausibel");
    expect(blankTip?.label).toBe("Unplausibel");

    // 4) Healthy sensor renders identically with zero fault styling or implausible chip.
    const healthyRow = rows[3];
    expect(healthyRow.querySelector(".ac-icon-wrap")?.classList.contains("is-fault")).toBe(false);
    expect(healthyRow.querySelector(".ac-sensor-val")?.classList.contains("is-fault")).toBe(false);
    expect(healthyRow.querySelector(".ac-implausible-chip")).toBeNull();
  });

  it("renders accessible loading skeleton with role='status', aria-busy, hidden placeholders, and header options", () => {
    const withHeader = renderTemplate(
      renderActuatorsSkeleton("Loading devices…", {
        showHeader: true,
        header: html`<div class="kc-card-header">Header</div>`,
      }),
    );
    const card = withHeader.querySelector<HTMLElement>("ha-card");
    expect(card?.classList.contains("no-header")).toBe(false);
    expect(withHeader.querySelector(".kc-card-header")?.textContent).toBe("Header");
    const skel = withHeader.querySelector<HTMLElement>(".kc-skeleton");
    expect(skel?.getAttribute("role")).toBe("status");
    expect(skel?.getAttribute("aria-busy")).toBe("true");
    expect(skel?.getAttribute("aria-label")).toBe("Loading devices…");
    const skelRows = withHeader.querySelectorAll(".ac-skel-row");
    expect(skelRows).toHaveLength(3);
    for (const row of skelRows) {
      expect(row.getAttribute("aria-hidden")).toBe("true");
    }

    const noHeaderBlank = renderTemplate(
      renderActuatorsSkeleton("   ", {
        showHeader: false,
        header: html`<div class="kc-card-header">Hidden</div>`,
      }),
    );
    expect(noHeaderBlank.querySelector("ha-card")?.classList.contains("no-header")).toBe(true);
    expect(noHeaderBlank.querySelector(".kc-card-header")).toBeNull();
    expect(noHeaderBlank.querySelector(".kc-skeleton")?.hasAttribute("aria-label")).toBe(false);
  });

  it("renders bundled physical-device helper chips only when mode_select or power_switch is present", () => {
    // Simple single-entity actuator (even with power_sensor_entity_id) renders ZERO .ac-aux-chips.
    const simpleHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          power_sensor_entity_id: "sensor.exhaust_w",
          mode_select_entity_id: null,
          power_switch_entity_id: "   ",
        }),
        makeCtx(),
      ),
    );
    expect(simpleHost.querySelector(".ac-aux-chips")).toBeNull();

    // Full unified cross-device fan: mode_select + plug ON + power_sensor.
    const onOpenMoreInfo = vi.fn();
    const fullHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "circulation_fan:number.umluft_oben_stufe",
          entity_id: "number.umluft_oben_stufe",
          name: "Umluft oben",
          role: "circulation_fan",
          role_label: "Circulation",
          mode_select_entity_id: "select.umluft_oben_modus",
          power_switch_entity_id: "switch.steckdose_umluft_oben",
          power_switch_is_on: true,
          power_sensor_entity_id: "sensor.steckdose_umluft_oben_leistung",
          power_w: 11.4,
        }),
        makeCtx({ lang: "en", onOpenMoreInfo }),
      ),
    );
    const group = fullHost.querySelector<HTMLElement>(".ac-aux-chips");
    expect(group?.getAttribute("role")).toBe("group");
    expect(group?.getAttribute("aria-label")).toBe("Linked device entities: Umluft oben");

    const modeBtn = fullHost.querySelector<HTMLButtonElement>('[data-aux-kind="mode_select"]');
    const plugBtn = fullHost.querySelector<HTMLButtonElement>('[data-aux-kind="power_switch"]');
    // Redundant valueless [Power ↗] chip is removed; .ac-power-cell itself opens power sensor more-info.
    expect(fullHost.querySelector('[data-aux-kind="power_sensor"]')).toBeNull();
    const powerCellBtn = fullHost.querySelector<HTMLButtonElement>(
      'button.ac-power-cell[data-power-sensor="sensor.steckdose_umluft_oben_leistung"]',
    );
    expect(modeBtn).not.toBeNull();
    expect(plugBtn).not.toBeNull();
    expect(powerCellBtn).not.toBeNull();

    expect(modeBtn?.classList.contains("is-muted")).toBe(true);
    expect(modeBtn?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:tune-variant");
    expect(modeBtn?.textContent?.trim()).toBe("Mode");
    expect(modeBtn?.getAttribute("aria-label")).toBe("Mode: Umluft oben");
    expect(modeBtn?.getAttribute("title")).toContain("select.umluft_oben_modus");

    expect(plugBtn?.classList.contains("is-ok")).toBe(true);
    expect(plugBtn?.getAttribute("data-plug-state")).toBe("on");
    expect(plugBtn?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:power-plug");
    expect(plugBtn?.textContent?.trim()).toBe("Plug: On");
    expect(plugBtn?.getAttribute("aria-label")).toBe("Plug: On: Umluft oben");
    expect(plugBtn?.getAttribute("title")).toContain("switch.steckdose_umluft_oben");

    expect(powerCellBtn?.textContent?.trim()).toBe("11.4 W");
    expect(powerCellBtn?.getAttribute("title")).toContain("sensor.steckdose_umluft_oben_leistung");

    modeBtn?.click();
    plugBtn?.click();
    powerCellBtn?.click();
    expect(onOpenMoreInfo).toHaveBeenNthCalledWith(1, "select.umluft_oben_modus");
    expect(onOpenMoreInfo).toHaveBeenNthCalledWith(2, "switch.steckdose_umluft_oben");
    expect(onOpenMoreInfo).toHaveBeenNthCalledWith(3, "sensor.steckdose_umluft_oben_leistung");

    // Mode conflict escalates mode chip to is-error + alert icon; plug OFF uses muted + power-plug-off-outline.
    const conflictHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          name: "Abluft",
          control_state: "mode_conflict",
          mode_select_entity_id: "select.abluft_modus",
          power_switch_entity_id: "switch.steckdose_abluft",
          power_switch_is_on: false,
          power_sensor_entity_id: null,
        }),
        makeCtx({ lang: "de" }),
      ),
    );
    const deModeBtn = conflictHost.querySelector<HTMLButtonElement>(
      '[data-aux-kind="mode_select"]',
    );
    const dePlugBtn = conflictHost.querySelector<HTMLButtonElement>(
      '[data-aux-kind="power_switch"]',
    );
    expect(deModeBtn?.classList.contains("is-error")).toBe(true);
    expect(deModeBtn?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:alert-outline");
    expect(deModeBtn?.textContent?.trim()).toBe("Modus");
    expect(deModeBtn?.getAttribute("aria-label")).toBe("Modus: Abluft");
    expect(dePlugBtn?.classList.contains("is-muted")).toBe(true);
    expect(dePlugBtn?.getAttribute("data-plug-state")).toBe("off");
    expect(dePlugBtn?.querySelector("ha-icon")?.getAttribute("icon")).toBe(
      "mdi:power-plug-off-outline",
    );
    expect(dePlugBtn?.textContent?.trim()).toBe("Steckdose: Aus");
    expect(conflictHost.querySelector('[data-aux-kind="power_sensor"]')).toBeNull();

    // Unavailable plug (power_switch_is_on: null) without mode_select renders warning tone + omits group aria-label if both blank.
    const unavailHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          actuator_id: "",
          entity_id: "",
          name: "   ",
          mode_select_entity_id: null,
          power_switch_entity_id: "switch.offline_plug",
          power_switch_is_on: null,
        }),
        makeCtx({
          lang: "en",
          lbl: makeLbl("en", { aux_group_label: "   " }),
        }),
      ),
    );
    expect(unavailHost.querySelector(".ac-aux-chips")?.hasAttribute("aria-label")).toBe(false);
    expect(unavailHost.querySelector('[data-aux-kind="mode_select"]')).toBeNull();
    const unavailPlug = unavailHost.querySelector<HTMLButtonElement>(
      '[data-aux-kind="power_switch"]',
    );
    expect(unavailPlug?.classList.contains("is-warn")).toBe(true);
    expect(unavailPlug?.getAttribute("data-plug-state")).toBe("unavailable");
    expect(unavailPlug?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:alert-outline");
    expect(unavailPlug?.textContent?.trim()).toBe("Plug");

    // Mode-only device omits power_switch chip.
    const modeOnlyHost = renderTemplate(
      renderActuatorDeviceRow(
        makeDevice({
          mode_select_entity_id: "select.fan_mode",
          power_switch_entity_id: null,
          power_sensor_entity_id: null,
        }),
        makeCtx({ lang: "en" }),
      ),
    );
    expect(modeOnlyHost.querySelector('[data-aux-kind="mode_select"]')).not.toBeNull();
    expect(modeOnlyHost.querySelector('[data-aux-kind="power_switch"]')).toBeNull();
  });

  it("renders visible implausible reason notes and clickable Recalibration due handoff buttons on sensor rows", () => {
    const onOpenMoreInfo = vi.fn();
    const onOpenCalSettings = vi.fn();
    const sensors = [
      makeActuatorSensor({
        entity_id: "sensor.canopy_rh",
        name: "Canopy RH",
        metric: "rh",
        is_implausible: true,
        plausibility_reason_label: "Saturated near 100% RH",
        calibration_due: true,
        calibrated_at: "2025-01-01",
      }),
    ];

    const adminHost = renderTemplate(
      renderActuatorSensorsSection(
        sensors,
        false,
        makeLbl("en"),
        onOpenMoreInfo,
        onOpenCalSettings,
      ),
    );
    expect(adminHost.querySelector("[data-sensor-implausible-reason]")?.textContent?.trim()).toBe(
      "Saturated near 100% RH",
    );
    const calDueBtn = adminHost.querySelector<HTMLButtonElement>(
      'button[data-action="open-calibration-settings"]',
    );
    expect(calDueBtn).not.toBeNull();
    calDueBtn?.click();
    expect(onOpenCalSettings).toHaveBeenCalledTimes(1);

    // Without admin calibration handoff callback, Recalibration due renders as static span
    const userHost = renderTemplate(
      renderActuatorSensorsSection(sensors, false, makeLbl("en"), onOpenMoreInfo),
    );
    expect(userHost.querySelector('button[data-action="open-calibration-settings"]')).toBeNull();
    expect(userHost.querySelector(".ac-cal-due-chip")?.tagName).toBe("SPAN");
  });
});
