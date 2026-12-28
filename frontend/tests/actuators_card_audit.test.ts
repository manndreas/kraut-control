import { afterEach, describe, expect, it, vi } from "vitest";

import { KrautControlActuatorsCard } from "../src/cards/actuators/actuators-card.ts";
import {
  consumeFieldGuideDeepLink,
  consumeSettingsHandoff,
  readLastActiveGrowbox,
} from "../src/shared/nav_handoff.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  ActuatorOverviewDevice,
  ActuatorOverviewPayload,
  HomeAssistant,
} from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeActuatorDevice, makeActuatorsPayload } from "./fixtures/payloads.ts";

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

function makePayload(overrides: Partial<ActuatorOverviewPayload> = {}): ActuatorOverviewPayload {
  return makeActuatorsPayload({
    found: true,
    language: "en",
    entry_id: "entry_1",
    growbox: "Main Tent",
    operating_mode: "autopilot",
    status_entity_id: "sensor.tent_status",
    excluded_count: 0,
    manual_hold_count: 0,
    server_now_utc: "2026-06-15T12:00:00Z",
    devices: [makeDevice()],
    ...overrides,
  });
}

afterEach(() => {
  dismissFallbackToast();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("actuators-card metadata, sizing, and resilient states", () => {
  it("exposes stub config, config form, grid options, and handles non-array payloads and blank empty_message", async () => {
    const stub = KrautControlActuatorsCard.getStubConfig();
    expect(stub.type).toBe("custom:kraut-control-actuators-card");
    expect(stub.scope).toBe("all");
    expect(stub.show_header).toBe(true);

    const form = KrautControlActuatorsCard.getConfigForm();
    expect(Array.isArray(form.schema)).toBe(true);
    expect(typeof form.computeLabel).toBe("function");

    const card = await mountCard(KrautControlActuatorsCard, { settle: false });
    expect(card.getGridOptions()).toEqual({ columns: "full", rows: "auto" });

    // Initial loading skeleton respects show_header: false
    let resolveInitial!: (val: unknown) => void;
    card.setConfig({ growbox: "Tent", show_header: false });
    card.hass = createMockHass({
      callWS: () =>
        new Promise((resolve) => {
          resolveInitial = resolve;
        }),
    }).hass;
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector("ha-card.no-header")).not.toBeNull();
    expect(card.shadowRoot?.querySelector(".kc-card-header")).toBeNull();
    expect(card.shadowRoot?.querySelector('.kc-skeleton[aria-busy="true"]')).not.toBeNull();

    // Whitespace empty_message falls back to localized default message
    resolveInitial({ found: false, language: "en", empty_message: "   ", devices: [] });
    await settle(card);
    expect(card.shadowRoot?.textContent).toContain("No active KrautControl growbox found.");

    // Malformed non-array devices/sensors never crash render or getCardSize
    card.setConfig({ growbox: "Malformed" });
    card.hass = createMockHass({
      payload: {
        found: true,
        language: "en",
        status_entity_id: "sensor.st",
        devices: null as unknown as ActuatorOverviewDevice[],
        sensors: "bad" as unknown as ActuatorOverviewPayload["sensors"],
      },
    }).hass;
    await settle(card);
    expect(card.getCardSize()).toBe(3);
    expect(card.shadowRoot?.textContent).toContain("No actuators configured");
  });

  it("renders full-card error box with Retry when initial fetch fails and no found payload exists", async () => {
    let fail = true;
    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Error Tent" },
      hass: createMockHass({
        callWS: () => {
          if (fail) throw new Error("Initial WS failure");
          return makePayload();
        },
      }).hass,
    });
    expect(card.shadowRoot?.querySelector(".kc-error-box")?.textContent).toContain(
      "Initial WS failure",
    );
    expect(card.shadowRoot?.querySelector(".ac-wrap")).toBeNull();

    fail = false;
    card.shadowRoot?.querySelector<HTMLButtonElement>(".kc-retry-btn")?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector(".kc-error-box")).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-actuator-id="fan.exhaust_1"]')).not.toBeNull();
  });

  it("omits entryId/scopeId in Settings and Setup Guide handoffs when entry_id is blank", async () => {
    const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "No Entry Tent" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: makePayload({
          entry_id: "   ",
          settings_path: " /kraut-control/settings ",
          field_guide_path: " /kraut-control/field-guide ",
          devices: [
            makeDevice({
              limit: {
                kind: "user_max",
                unconstrained_pct: 90,
                applied_pct: 60,
                setting_entity_id: null,
              },
              capacity_state: "at_capacity",
            }),
          ],
        }),
      }).hass,
    });
    expect(readLastActiveGrowbox()).toBeNull();

    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-limit-settings="true"]')?.click();
    expect(consumeSettingsHandoff()).toEqual({ openLimits: true });

    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-capacity-guide="true"]')?.click();
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "setup" });

    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    // Footer settings click with empty entry_id and non-lung_room scope has no handoff fields; still navigates
    expect(pushSpy).toHaveBeenCalledWith(null, "", "/kraut-control/settings");
  });
});

describe("actuators-card excluded parity, strict timestamp parsing, and numeric guards", () => {
  it("treats control_state='excluded' identically to excluded=true in Resume All, timer expiry, and menu reconcile", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));

    let pushCb: ((payload: unknown) => void) | null = null;
    let wsRefreshCalls = 0;
    const serviceCalls: Array<Record<string, unknown>> = [];

    const initialPayload = makePayload({
      excluded_count: 2,
      manual_hold_count: 1,
      devices: [
        makeDevice({
          actuator_id: "  fan.state_excluded  ",
          entity_id: "  fan.state_excluded  ",
          name: "State Excluded Fan",
          excluded: false,
          control_state: "excluded",
          excluded_until: "2026-06-15T12:00:10Z",
        }),
        makeDevice({
          actuator_id: "   ",
          entity_id: "  switch.fallback_hold  ",
          name: "Fallback Hold",
          excluded: false,
          control_state: "manual_hold",
          manual_hold_until: "2026-06-15T12:00:10Z",
        }),
        makeDevice({
          actuator_id: "fan.active_stale_until",
          entity_id: "fan.active_stale_until",
          name: "Active With Stale Timer",
          excluded: false,
          control_state: "active",
          excluded_until: "2026-06-15T11:00:00Z",
          manual_hold_until: "2026-06-15T11:00:00Z",
        }),
        makeDevice({
          actuator_id: "   ",
          entity_id: "   ",
          name: "Blank ID Excluded",
          excluded: true,
          control_state: "excluded",
          excluded_until: "2026-06-15T11:00:00Z",
        }),
      ],
    });

    const card = await mountCard(KrautControlActuatorsCard, { settle: false });
    card.setConfig({ growbox: "Parity Tent" });
    card.hass = createMockHass({
      subscribe: {
        subscribeMessage: async (cb) => {
          pushCb = cb as (payload: unknown) => void;
          pushCb(initialPayload);
          return () => {};
        },
      },
      callWS: () => {
        wsRefreshCalls += 1;
        return initialPayload;
      },
      callService: async (_d, _s, data) => {
        serviceCalls.push(data ?? {});
      },
    }).hass;
    await vi.advanceTimersByTimeAsync(10);
    await card.updateComplete;

    // Open Extend menu on control_state="excluded" device with trimmed ID and on manual_hold with fallback entity_id
    card.shadowRoot
      ?.querySelector<HTMLButtonElement>('[data-actuator-id="fan.state_excluded"] .ac-extend-btn')
      ?.click();
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector('.ac-menu[data-menu-mode="extend"]')).not.toBeNull();

    // Push keeps valid ISO excluded_until -> menu stays open
    pushCb!({ ...initialPayload });
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector('.ac-menu[data-menu-mode="extend"]')).not.toBeNull();

    // Advance 5s (still before 12:00:10Z expiry) -> boundary refresh does NOT fire prematurely
    expect(wsRefreshCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(5_000);
    // Trigger visibility tick while timers are still in the future -> _expiredTimerKey returns null
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10);
    expect(wsRefreshCalls).toBe(0);

    // Advance 30s past expiry -> boundary refresh fires for BOTH control_state="excluded" and manual_hold timers (skipping blank ID)
    await vi.advanceTimersByTimeAsync(30_000);
    expect(wsRefreshCalls).toBe(1);

    // Push malformed excluded_until ("3000" bare number) -> strict validation closes Extend menu!
    pushCb!({
      ...initialPayload,
      devices: [
        { ...initialPayload.devices[0], excluded_until: "3000" },
        initialPayload.devices[1],
      ],
    });
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector(".ac-menu")).toBeNull();

    // Resume All includes BOTH control_state="excluded" (excluded: false) and manual_hold, skipping active & blank ID
    card.shadowRoot?.querySelector<HTMLButtonElement>(".ac-resume-all-btn")?.click();
    await vi.advanceTimersByTimeAsync(10);
    expect(serviceCalls.map((c) => c.actuator_entity_id)).toEqual([
      "fan.state_excluded",
      "switch.fallback_hold",
    ]);
  });

  it("rejects bare-number, rollover, out-of-range, and blank timer deadlines without spinning boundary refreshes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));

    let wsRefreshCalls = 0;
    const badTimestamps = [
      "42",
      "3000",
      "0050-01-01T00:00:00Z",
      "2026-02-30T12:00:00Z",
      "2026-06-15T25:00:00Z",
      "not-a-date",
      "   ",
      null,
    ];

    const payload = makePayload({
      excluded_count: badTimestamps.length,
      devices: badTimestamps.map((ts, i) =>
        makeDevice({
          actuator_id: `fan.bad_${i}`,
          entity_id: `fan.bad_${i}`,
          excluded: true,
          control_state: "excluded",
          excluded_until: ts,
        }),
      ),
    });

    const card = await mountCard(KrautControlActuatorsCard, { settle: false });
    card.setConfig({ growbox: "Bad Timers" });
    card.hass = createMockHass({
      subscribe: {
        subscribeMessage: async (cb) => {
          (cb as (p: unknown) => void)(payload);
          return () => {};
        },
      },
      callWS: () => {
        wsRefreshCalls += 1;
        return payload;
      },
    }).hass;
    await vi.advanceTimersByTimeAsync(65_000);
    expect(wsRefreshCalls).toBe(0);

    // Non-finite serverNowMs safely returns null from _expiredTimerKey
    const cardInternal = card as unknown as {
      _expiredTimerKey: (now: number) => string | null;
    };
    expect(cardInternal._expiredTimerKey(Number.NaN)).toBeNull();
    expect(cardInternal._expiredTimerKey(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("sanitizes non-finite, negative, fractional, and non-numeric Tier-1 counts", async () => {
    const cases: Array<{
      excluded: unknown;
      hold: unknown;
      expectExcludedChip: boolean;
      expectHoldChip: boolean;
      expectResumeAll: boolean;
      expectedText?: string;
    }> = [
      {
        excluded: Number.NaN,
        hold: 2.9,
        expectExcludedChip: false,
        expectHoldChip: true,
        expectResumeAll: true,
        expectedText: "2 manual holds",
      },
      {
        excluded: Number.POSITIVE_INFINITY,
        hold: Number.NEGATIVE_INFINITY,
        expectExcludedChip: false,
        expectHoldChip: false,
        expectResumeAll: false,
      },
      {
        excluded: -3,
        hold: "2",
        expectExcludedChip: false,
        expectHoldChip: false,
        expectResumeAll: false,
      },
      {
        excluded: 1.8,
        hold: -1,
        expectExcludedChip: true,
        expectHoldChip: false,
        expectResumeAll: true,
        expectedText: "1 paused",
      },
    ];

    for (const c of cases) {
      const card = await mountCard(KrautControlActuatorsCard, {
        config: { growbox: "Counts" },
        hass: createMockHass({
          payload: makePayload({
            excluded_count: c.excluded as number,
            manual_hold_count: c.hold as number,
          }),
        }).hass,
      });
      const root = card.shadowRoot!;
      expect(Boolean(root.querySelector(".ac-safety-note"))).toBe(c.expectExcludedChip);
      expect(Boolean(root.querySelector(".ac-resume-all-btn"))).toBe(c.expectResumeAll);
      if (c.expectedText) {
        expect(root.textContent).toContain(c.expectedText);
      }
      if (!c.expectExcludedChip && !c.expectHoldChip) {
        expect(root.querySelector(".ac-tier1")).toBeNull();
      }
      card.remove();
    }
  });

  it("rejects non-finite/non-positive durations and clamps out-of-range positive durations", async () => {
    const serviceCalls: Array<Record<string, unknown>> = [];
    const dev = makeDevice();
    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Durations" },
      hass: createMockHass({
        payload: makePayload({ devices: [dev] }),
        callService: async (_d, _s, data) => {
          serviceCalls.push(data ?? {});
        },
      }).hass,
    });

    const cardInternal = card as unknown as {
      _setExclusion: (
        d: ActuatorOverviewDevice,
        excluded: boolean,
        durationMinutes?: number,
        extend?: boolean,
      ) => Promise<void>;
    };

    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      -30,
      "30" as unknown as number,
    ]) {
      await cardInternal._setExclusion(dev, true, bad, false);
    }
    expect(serviceCalls).toHaveLength(0);

    // Clamps below 1 min to 1 and above 43200 min to 43200
    await cardInternal._setExclusion(dev, true, 0.2, false);
    await cardInternal._setExclusion(dev, true, 999_999, true);
    expect(serviceCalls.map((c) => c.duration_minutes)).toEqual([1, 43_200]);
    expect(serviceCalls[1].extend).toBe(true);
  });
});

describe("actuators-card aria-busy, menu lifecycle, outside-click, and focus restoration", () => {
  it("sets aria-busy on .ac-resume-all-btn and busy row buttons while in flight, but omits aria-busy when disabled by !canControl", async () => {
    let resolveSvc!: () => void;
    const paused1 = makeDevice({
      actuator_id: "fan.a",
      entity_id: "fan.a",
      name: "Fan A",
      excluded: true,
      control_state: "excluded",
    });
    const paused2 = makeDevice({
      actuator_id: "fan.b",
      entity_id: "fan.b",
      name: "Fan B",
      excluded: true,
      control_state: "excluded",
    });

    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Busy Tent" },
      hass: createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            (cb as (p: unknown) => void)(
              makePayload({
                excluded_count: 2,
                devices: [paused1, paused2],
              }),
            );
            return () => {};
          },
        },
        callService: () =>
          new Promise<void>((resolve) => {
            resolveSvc = resolve;
          }),
      }).hass,
    });
    const root = card.shadowRoot!;
    const resumeAllBtn = root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!;
    const resumeA = root.querySelector<HTMLButtonElement>(
      '[data-actuator-id="fan.a"] .ac-resume-btn',
    )!;
    const resumeB = root.querySelector<HTMLButtonElement>(
      '[data-actuator-id="fan.b"] .ac-resume-btn',
    )!;

    expect(resumeAllBtn.hasAttribute("aria-busy")).toBe(false);
    expect(resumeA.hasAttribute("aria-busy")).toBe(false);

    // Single-device action sets aria-busy on that row AND .ac-resume-all-btn, leaving sibling interactive
    resumeA.click();
    await settle(card);
    expect(resumeA.getAttribute("aria-busy")).toBe("true");
    expect(resumeA.disabled).toBe(true);
    expect(resumeB.hasAttribute("aria-busy")).toBe(false);
    expect(resumeB.disabled).toBe(false);
    expect(resumeAllBtn.getAttribute("aria-busy")).toBe("true");
    expect(resumeAllBtn.disabled).toBe(true);

    resolveSvc();
    await settle(card);
    expect(resumeA.hasAttribute("aria-busy")).toBe(false);
    expect(resumeAllBtn.hasAttribute("aria-busy")).toBe(false);

    // Resume All sets aria-busy on .ac-resume-all-btn and ALL paused rows
    resumeAllBtn.focus();
    resumeAllBtn.click();
    await settle(card);
    expect(resumeAllBtn.getAttribute("aria-busy")).toBe("true");
    expect(resumeA.getAttribute("aria-busy")).toBe("true");
    expect(resumeB.getAttribute("aria-busy")).toBe("true");
    // While resumingAll is true, outside clicks and _toggleMenu cannot open/close anything
    document.body.click();
    resolveSvc();
    await settle(card);
    resolveSvc();
    await settle(card);
    expect(resumeAllBtn.hasAttribute("aria-busy")).toBe(false);

    // Whitespace-only status_entity_id disables controls WITHOUT setting aria-busy
    const noCtrlCard = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "No Ctrl", entity: "   " },
      hass: createMockHass({
        payload: makePayload({
          status_entity_id: "   ",
          excluded_count: 1,
          devices: [paused1],
        }),
      }).hass,
    });
    const disabledBtn =
      noCtrlCard.shadowRoot!.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!;
    expect(disabledBtn.disabled).toBe(true);
    expect(disabledBtn.hasAttribute("aria-busy")).toBe(false);
  });

  it("dismisses menu on outside click, switches rows cleanly, locks during busy, and cleans up on disconnect", async () => {
    let resolveSvc!: () => void;
    const devA = makeDevice({ actuator_id: "fan.a", entity_id: "fan.a", name: "Fan A" });
    const devB = makeDevice({ actuator_id: "fan.b", entity_id: "fan.b", name: "Fan B" });

    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Menu Tent" },
      hass: createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            (cb as (p: unknown) => void)(makePayload({ devices: [devA, devB] }));
            return () => {};
          },
        },
        callService: () =>
          new Promise<void>((resolve) => {
            resolveSvc = resolve;
          }),
      }).hass,
    });
    const root = card.shadowRoot!;
    const pauseA = root.querySelector<HTMLButtonElement>(
      '[data-actuator-id="fan.a"] .ac-pause-btn',
    )!;
    const pauseB = root.querySelector<HTMLButtonElement>(
      '[data-actuator-id="fan.b"] .ac-pause-btn',
    )!;

    // Open Row A menu -> clicking inside menu label keeps it open
    pauseA.click();
    await settle(card);
    expect(root.querySelector('[data-actuator-id="fan.a"] .ac-menu')).not.toBeNull();
    root.querySelector<HTMLElement>(".ac-menu-label")?.click();
    await settle(card);
    expect(root.querySelector('[data-actuator-id="fan.a"] .ac-menu')).not.toBeNull();

    // Clicking Row B's pause button switches menu cleanly from A to B
    pauseB.click();
    await settle(card);
    expect(root.querySelector('[data-actuator-id="fan.a"] .ac-menu')).toBeNull();
    expect(root.querySelector('[data-actuator-id="fan.b"] .ac-menu')).not.toBeNull();

    // Clicking outside on document.body closes Row B's menu without stealing focus
    const externalBtn = document.createElement("button");
    document.body.appendChild(externalBtn);
    try {
      externalBtn.focus();
      externalBtn.click();
      await settle(card);
      expect(root.querySelector(".ac-menu")).toBeNull();
      expect(document.activeElement).toBe(externalBtn);
    } finally {
      externalBtn.remove();
    }

    // Re-open Row A menu, click Row A's trigger again to toggle-close and restore focus
    pauseA.click();
    await settle(card);
    pauseA.click();
    await settle(card);
    expect(root.querySelector(".ac-menu")).toBeNull();
    expect(root.activeElement).toBe(pauseA);

    // While Row A is busy (via direct service call while Row A menu stays open), outside click and Escape do not close it
    pauseA.click();
    await settle(card);
    // Start a service call on Row B (not busy on A), verify Row A can still close, then test busy on Row A
    const cardInternal = card as unknown as {
      _busyIds: Set<string>;
      _resumingAll: boolean;
      _toggleMenu: (id: string, mode: "pause" | "extend") => void;
      _isRowBusy: (id: string) => boolean;
      _onDocClick: (ev: MouseEvent) => void;
    };
    expect(cardInternal._isRowBusy("   ")).toBe(false);
    expect(cardInternal._isRowBusy("cooler:climate.unknown")).toBe(false);
    cardInternal._busyIds = new Set(["fan.a", "climate.unknown"]);
    expect(cardInternal._isRowBusy("  cooler:climate.unknown  ")).toBe(true);
    // Outside click while Row A is busy is ignored
    document.body.click();
    await settle(card);
    expect(root.querySelector('[data-actuator-id="fan.a"] .ac-menu')).not.toBeNull();
    // _toggleMenu ignores blank ID, busy ID, and missing status entity
    cardInternal._toggleMenu("   ", "pause");
    cardInternal._toggleMenu("fan.a", "pause");
    expect(root.querySelector('[data-actuator-id="fan.a"] .ac-menu')).not.toBeNull();

    // Clear busy, then disconnect while menu is open -> menu closes and listener detaches cleanly
    cardInternal._busyIds = new Set();
    cardInternal._resumingAll = true;
    expect(cardInternal._isRowBusy("fan.b")).toBe(true);
    cardInternal._resumingAll = false;
    card.remove();
    // Calling _onDocClick after close is a safe no-op
    cardInternal._onDocClick(new MouseEvent("click"));

    // Reconnect and verify menu stays closed and works cleanly again
    document.body.appendChild(card);
    await settle(card);
    expect(root.querySelector(".ac-menu")).toBeNull();
    expect(typeof resolveSvc).toBe("undefined");
  });

  it("reconciles open menu on missing control entity, removed device, blank entity_id, and manual_hold", async () => {
    let pushCb: ((payload: unknown) => void) | null = null;
    const holdDev = makeDevice({
      actuator_id: "fan.hold",
      entity_id: "fan.hold",
      excluded: false,
      control_state: "manual_hold",
      manual_hold_until: null,
    });
    const base = makePayload({ manual_hold_count: 1, devices: [holdDev] });

    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Reconcile Tent" },
      hass: createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            pushCb = cb as (p: unknown) => void;
            pushCb(base);
            return () => {};
          },
        },
      }).hass,
    });
    const root = card.shadowRoot!;

    // Manual hold without expiry keeps Extend menu open across identical push
    root.querySelector<HTMLButtonElement>(".ac-extend-btn")!.click();
    await settle(card);
    expect(root.querySelector(".ac-menu")).not.toBeNull();
    pushCb!({ ...base });
    await settle(card);
    expect(root.querySelector(".ac-menu")).not.toBeNull();

    // Removing status_entity_id closes open menu
    pushCb!({ ...base, status_entity_id: null });
    await settle(card);
    expect(root.querySelector(".ac-menu")).toBeNull();

    // Restore control entity, reopen menu, then remove device -> closes open menu
    pushCb!(base);
    await settle(card);
    root.querySelector<HTMLButtonElement>(".ac-extend-btn")!.click();
    await settle(card);
    expect(root.querySelector(".ac-menu")).not.toBeNull();
    pushCb!({ ...base, devices: [] });
    await settle(card);
    expect(root.querySelector(".ac-menu")).toBeNull();

    // Restore device, reopen menu, then strip its entity_id -> closes open menu
    pushCb!(base);
    await settle(card);
    root.querySelector<HTMLButtonElement>(".ac-extend-btn")!.click();
    await settle(card);
    pushCb!({
      ...base,
      devices: [{ ...holdDev, actuator_id: "   ", entity_id: "   " }],
    });
    await settle(card);
    expect(root.querySelector(".ac-menu")).toBeNull();
  });

  it("restores focus after menu action and alert dismiss only when external focus is absent", async () => {
    let fail = false;
    let resolveSvc!: () => void;
    let rejectSvc!: (err: Error) => void;
    const dev = makeDevice();

    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Focus Tent" },
      hass: createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            (cb as (p: unknown) => void)(makePayload({ devices: [dev] }));
            return () => {};
          },
        },
        callService: () =>
          new Promise<void>((res, rej) => {
            resolveSvc = res;
            rejectSvc = rej;
          }),
      }).hass,
    });
    const root = card.shadowRoot!;

    // 1) Normal menu action restores focus back to .ac-pause-btn when focus dropped to body
    root.querySelector<HTMLButtonElement>(".ac-pause-btn")!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>(".ac-menu-btn")!.click();
    await settle(card);
    resolveSvc();
    await settle(card);
    expect(root.activeElement).toBe(root.querySelector(".ac-pause-btn"));

    // 2) If user moved focus to an external input while service call was in flight, do NOT steal focus
    const externalInput = document.createElement("input");
    document.body.appendChild(externalInput);
    try {
      root.querySelector<HTMLButtonElement>(".ac-pause-btn")!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>(".ac-menu-btn")!.click();
      await settle(card);
      externalInput.focus();
      expect(document.activeElement).toBe(externalInput);
      resolveSvc();
      await settle(card);
      expect(document.activeElement).toBe(externalInput);
    } finally {
      externalInput.remove();
    }

    // 3) If focus moved to another element inside shadowRoot while in flight, do NOT steal focus
    const identBtn = root.querySelector<HTMLButtonElement>(".ac-ident")!;
    root.querySelector<HTMLButtonElement>(".ac-pause-btn")!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>(".ac-menu-btn")!.click();
    await settle(card);
    identBtn.focus();
    fail = true;
    if (fail) rejectSvc(new Error("boom"));
    await settle(card);
    expect(root.activeElement).toBe(identBtn);

    // 4) Dismissing error alert restores focus when documentElement or body has focus
    document.documentElement.tabIndex = -1;
    document.documentElement.focus();
    root.querySelector<HTMLButtonElement>(".kc-alert-dismiss")!.click();
    await settle(card);
    expect(root.querySelector(".ac-action-alert")).toBeNull();
    expect(root.activeElement).toBe(identBtn);
    document.documentElement.removeAttribute("tabindex");
  });
});

describe("actuators-card prototype safety, watch keys, polling, and concurrency", () => {
  it("guards Object.prototype keys in hass.states and attributes, deduplicates sensors/extracts, and tracks all actuator attributes", async () => {
    let wsCalls = 0;
    const payload = makePayload({
      status_entity_id: "toString",
      lung_room_status_entity_id: "constructor",
      devices: [
        makeDevice({
          actuator_id: "light.dim",
          entity_id: "light.dim",
          extract_entity_id: "  fan.ext  ",
          power_sensor_entity_id: "  sensor.pwr  ",
        }),
        makeDevice({
          actuator_id: "cover.shade",
          entity_id: "cover.shade",
          extract_entity_id: "fan.ext",
          power_sensor_entity_id: "valueOf",
        }),
        makeDevice({
          actuator_id: "climate.ac",
          entity_id: "climate.ac",
          extract_entity_id: "fan.missing_extract",
        }),
      ],
      sensors: [
        {
          entity_id: "  sensor.t1  ",
          name: "Temp 1",
          metric: "temp",
          placement: "canopy",
          placement_label: "Canopy",
          is_control: true,
          value_label: "24 °C",
          is_unavailable: false,
        },
        {
          entity_id: "sensor.t1",
          name: "Duplicate Temp",
          metric: "temp",
          placement: "canopy",
          placement_label: "Canopy",
          is_control: true,
          value_label: "24 °C",
          is_unavailable: false,
        },
        {
          entity_id: "   ",
          name: "Blank Sensor",
          metric: "rh",
          placement: "upper",
          placement_label: "Upper",
          is_control: false,
          value_label: "—",
          is_unavailable: false,
        },
        {
          entity_id: "hasOwnProperty",
          name: "Proto Sensor",
          metric: "rh",
          placement: "lower",
          placement_label: "Lower",
          is_control: false,
          value_label: "—",
          is_unavailable: false,
        },
      ],
    });

    const makeHassWithStates = (states: HomeAssistant["states"]): HomeAssistant =>
      createMockHass({
        states,
        callWS: () => {
          wsCalls += 1;
          return payload;
        },
      }).hass;

    const baseStates: HomeAssistant["states"] = {
      "light.dim": { state: "on", attributes: { brightness: 120 } },
      "cover.shade": { state: "open", attributes: { current_position: 50 } },
      "climate.ac": {
        state: "heat",
        attributes: { hvac_action: null, preset_mode: "eco", temperature: 22 },
      },
      "fan.ext": { state: "on" },
      "sensor.pwr": { state: "40" },
      "sensor.t1": { state: "24.0" },
    };

    const card = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Proto Tent" },
      hass: makeHassWithStates(baseStates),
    });
    expect(wsCalls).toBe(1);

    // Changing brightness triggers fallback refresh
    card.hass = makeHassWithStates({
      ...baseStates,
      "light.dim": { state: "on", attributes: { brightness: 200 } },
    });
    await settle(card);
    expect(wsCalls).toBe(2);

    // Changing preset_mode triggers fallback refresh
    card.hass = makeHassWithStates({
      ...baseStates,
      "light.dim": { state: "on", attributes: { brightness: 200 } },
      "climate.ac": {
        state: "heat",
        attributes: { hvac_action: null, preset_mode: "boost", temperature: 22 },
      },
    });
    await settle(card);
    expect(wsCalls).toBe(3);

    // Lung room status without last_updated still works cleanly
    const lungPayload = makePayload({ lung_room_status_entity_id: "sensor.lung" });
    let lungWsCalls = 0;
    const lungCard = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Lung Tent" },
      hass: createMockHass({
        states: { "sensor.lung": { state: "idle" } },
        callWS: () => {
          lungWsCalls += 1;
          return lungPayload;
        },
      }).hass,
    });
    expect(lungWsCalls).toBe(1);
    lungCard.remove();
  });

  it("handles backwards clock jumps and cooldown-gated trailing debounce in power refresh", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
    let wsCalls = 0;
    let failWs = false;
    const payload = makePayload({
      devices: [makeDevice({ power_sensor_entity_id: "sensor.led_w" })],
    });
    const buildHass = (power: string, status = "optimal"): HomeAssistant =>
      createMockHass({
        states: {
          "sensor.tent_status": { state: status },
          "sensor.led_w": { state: power },
        },
        callWS: () => {
          wsCalls += 1;
          if (failWs) throw new Error("ws fail");
          return payload;
        },
      }).hass;

    const card = await mountCard(KrautControlActuatorsCard, { settle: false });
    card.setConfig({ growbox: "Clock Tent" });
    card.hass = buildHass("10");
    await vi.advanceTimersByTimeAsync(10);
    await card.updateComplete;
    expect(wsCalls).toBe(1);

    // Leading power refresh sets _lastPowerRefreshMs
    card.hass = buildHass("50");
    await vi.advanceTimersByTimeAsync(10);
    expect(wsCalls).toBe(2);

    // System clock steps backwards 60s -> elapsed < 0 refreshes immediately instead of waiting 62.5s
    vi.setSystemTime(Date.parse("2026-06-15T11:59:00Z"));
    card.hass = buildHass("75");
    await vi.advanceTimersByTimeAsync(10);
    expect(wsCalls).toBe(3);

    // Schedule trailing debounce, then enter error cooldown before it fires -> timer exits cleanly
    card.hass = buildHass("90"); // within 2500ms -> schedules debounce timer
    failWs = true;
    // Simulate error cooldown starting while debounce timer is pending
    const widget = (
      card as unknown as {
        _widget: { refresh: () => Promise<void> };
      }
    )._widget;
    await widget.refresh();
    expect(wsCalls).toBe(4);
    await vi.advanceTimersByTimeAsync(3000);
    // Debounce timer saw active error cooldown and skipped refreshing
    expect(wsCalls).toBe(4);
  });

  it("retries subscribe on periodic fallback poll and skips ticks while loading or in error cooldown", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
    let subscribeAttempts = 0;
    let shouldSubscribeSucceed = false;
    let wsCalls = 0;
    const payload = makePayload();

    const card = await mountCard(KrautControlActuatorsCard, { settle: false });
    card.setConfig({ growbox: "Poll Tent" });
    card.hass = createMockHass({
      subscribe: {
        subscribeMessage: async (cb) => {
          subscribeAttempts += 1;
          if (!shouldSubscribeSucceed) {
            throw new Error("temporary subscribe error");
          }
          (cb as (p: unknown) => void)(payload);
          return () => {};
        },
      },
      callWS: () => {
        wsCalls += 1;
        return payload;
      },
    }).hass;
    await vi.advanceTimersByTimeAsync(10);
    await card.updateComplete;
    expect(subscribeAttempts).toBe(1);
    expect(wsCalls).toBe(1);

    // Periodic 30s tick invokes _widget.sync(false) to recover live subscription
    shouldSubscribeSucceed = true;
    await vi.advanceTimersByTimeAsync(30_000);
    await card.updateComplete;
    expect(subscribeAttempts).toBe(2);

    // Also verify tick skips while in error cooldown
    let failCalls = 0;
    const errCard = await mountCard(KrautControlActuatorsCard, { settle: false });
    errCard.setConfig({ growbox: "Cooldown Tent" });
    errCard.hass = createMockHass({
      callWS: () => {
        failCalls += 1;
        throw new Error("offline");
      },
    }).hass;
    await vi.advanceTimersByTimeAsync(10);
    expect(failCalls).toBe(1);
    // Trigger onVisible while retryAfterMs is still in the future (15s cooldown) -> tick returns early
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10);
    expect(failCalls).toBe(1);
    errCard.remove();
  });

  it("aborts in-flight actions cleanly on set hass(null), language change, and target change; emits { host: this } toasts", async () => {
    const notifications: Array<{ message: string; target: EventTarget | null }> = [];
    const onNotif = (ev: Event): void => {
      notifications.push({
        message: (ev as CustomEvent<{ message: string }>).detail.message,
        target: ev.target,
      });
    };
    window.addEventListener("hass-notification", onNotif);

    let resolveSvc!: () => void;
    let svcCalls = 0;
    const paused1 = makeDevice({
      actuator_id: "fan.one",
      entity_id: "fan.one",
      excluded: true,
      control_state: "excluded",
      excluded_until: "2026-12-31T14:00:00Z",
    });
    const paused2 = makeDevice({
      actuator_id: "fan.two",
      entity_id: "fan.two",
      excluded: true,
      control_state: "excluded",
      excluded_until: "2026-12-31T14:00:00Z",
    });
    const payload = makePayload({ excluded_count: 2, devices: [paused1, paused2] });
    const buildHass = (): HomeAssistant =>
      createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            (cb as (p: unknown) => void)(payload);
            return () => {};
          },
        },
        callService: () => {
          svcCalls += 1;
          return new Promise<void>((res) => {
            resolveSvc = res;
          });
        },
      }).hass;

    const card: KrautControlActuatorsCard = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Race Tent", language: "en" },
      hass: buildHass(),
    });
    try {
      const root = card.shadowRoot!;

      // 1) set hass(null) mid-Resume-All clears busy/_resumingAll, closes menu, halts loop, suppresses toast
      root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
      await settle(card);
      expect(svcCalls).toBe(1);
      card.hass = null;
      resolveSvc();
      await settle(card);
      expect(svcCalls).toBe(1);
      expect(notifications).toHaveLength(0);

      // 2) Reattach hass, test singular Resume-All toast originates from host (bubbles to window)
      const singlePayload = makePayload({ excluded_count: 1, devices: [paused1] });
      card.hass = createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            (cb as (p: unknown) => void)(singlePayload);
            return () => {};
          },
        },
        callService: async () => {},
      }).hass;
      await settle(card);
      root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
      await settle(card);
      expect(notifications.at(-1)?.message).toBe("Resumed 1 device.");
      expect(notifications.at(-1)?.target).toBe(card);

      // 3) Total failure in Resume All (resumed === 0): sets _actionError, emits NO toast, skips fallback refresh
      const totalFailNotifBefore = notifications.length;
      let totalFailWs = 0;
      const failCard = await mountCard(KrautControlActuatorsCard, {
        config: { growbox: "Fail All Tent", language: "en" },
        hass: createMockHass({
          callWS: () => {
            totalFailWs += 1;
            return singlePayload;
          },
          callService: async () => {
            throw new Error("All resume calls failed");
          },
        }).hass,
      });
      const wsBeforeFailAll = totalFailWs;
      failCard.shadowRoot!.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
      await settle(failCard);
      expect(notifications).toHaveLength(totalFailNotifBefore);
      expect(totalFailWs).toBe(wsBeforeFailAll);
      expect(failCard.shadowRoot!.querySelector(".ac-action-alert")?.textContent).toContain(
        "All resume calls failed",
      );
      failCard.remove();

      // 4) Direct _resumeAllInScope and _setExclusion early guards when detached or missing status_entity_id
      const cardInternal = card as unknown as {
        _resumeAllInScope: () => Promise<void>;
        _setExclusion: (d: ActuatorOverviewDevice, excluded: boolean) => Promise<void>;
        _actionError: string | null;
      };
      // Language-only setConfig clears stale _actionError
      cardInternal._actionError = "Old English error";
      await card.updateComplete;
      expect(root.querySelector(".ac-action-alert")).not.toBeNull();
      card.setConfig({ growbox: "Race Tent", language: "de" });
      await settle(card);
      expect(root.querySelector(".ac-action-alert")).toBeNull();

      // Detached early-return guards
      card.remove();
      await cardInternal._resumeAllInScope();
      await cardInternal._setExclusion(paused1, false);
    } finally {
      window.removeEventListener("hass-notification", onNotif);
    }
  });
});
