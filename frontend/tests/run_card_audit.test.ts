/**
 * Deep behavioral, security, prototype-safety, numeric-guard, concurrency,
 * accessibility, handoff, and lifecycle test suite for
 * `frontend/src/cards/run/run-card.ts`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { cardMeta } from "../src/cards/meta.ts";
import { KrautControlRunCard, type RunCardConfig } from "../src/cards/run/run-card.ts";
import {
  ACTIVE_GROWBOX_STORAGE_KEY,
  consumeRunHandoff,
  consumeSettingsHandoff,
  dispatchScrollToRun,
  hasFullRunCard,
  RUN_HANDOFF_STORAGE_KEY,
  requestRunHandoff,
  SETTINGS_HANDOFF_STORAGE_KEY,
} from "../src/shared/nav_handoff.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  HarvestSlotPreference,
  HomeAssistant,
  LightsOnShiftPayload,
  RunHarvestReadinessPayload,
  RunOverviewPayload,
  RunPhasePlanItem,
  RunPhasePlanPayload,
} from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeRunCarbonFilter as makeAkf,
  makeRunEnergy as makeEnergy,
  makeRunPayload as makePayload,
} from "./fixtures/payloads.ts";

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "__proto__",
];

const UNSAFE_NAV_PATHS: readonly string[] = [
  "javascript:alert(1)",
  "JavaScript:void(0)",
  "https://evil.example/phish",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "//evil.example/redirect",
  "/\\evil.example/open",
  "/kraut-control\\backslash",
  "/kraut-control/space path",
  "/kraut-control/tab\tpath",
  "/kraut-control/nul\u0000path",
  "/kraut-control/lf\npath",
  "/kraut-control/del\u007fpath",
  "/kraut-control/c1\u0085path",
  "   ",
  "",
];

afterEach(() => {
  cleanupDom();
  dismissFallbackToast();
  window.sessionStorage.removeItem(RUN_HANDOFF_STORAGE_KEY);
  window.sessionStorage.removeItem(SETTINGS_HANDOFF_STORAGE_KEY);
  window.sessionStorage.removeItem(ACTIVE_GROWBOX_STORAGE_KEY);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function requireEl<T extends Element>(root: ShadowRoot | null, selector: string): T {
  const el = root?.querySelector<T>(selector) ?? null;
  expect(el, `Expected element matching "${selector}"`).not.toBeNull();
  return el as T;
}

function makePlan(overrides: Partial<RunPhasePlanPayload> = {}): RunPhasePlanPayload {
  return {
    total_planned_days: 90,
    is_custom: false,
    active_phase_due: false,
    active_planned_days: 15,
    phase_plan_due_entity_id: "binary_sensor.flower_tent_1_phase_plan_due",
    items: [
      {
        phase: "seedling",
        label: "Seedling",
        planned_days: 14,
        actual_days: 14,
        status: "completed",
        is_custom: false,
        due: false,
      },
      {
        phase: "early_veg",
        label: "Early Veg",
        planned_days: 15,
        actual_days: 10,
        status: "active",
        is_custom: false,
        due: false,
      },
    ],
    ...overrides,
  };
}

function makeHarvest(
  overrides: Partial<RunHarvestReadinessPayload> = {},
): RunHarvestReadinessPayload {
  return {
    reference_basis: "flower_day",
    current_day: 60,
    window_start_day: 56,
    window_end_day: 70,
    expected_harvest_day: 63,
    window_status: "in_window",
    progress_pct: 85,
    trichome_count: 1,
    latest_trichomes: null,
    trichome_stage: "approaching",
    estimated_days_to_target: 3,
    harvest_slot_preference: "any_time",
    harvest_ready_marked: false,
    slot_available: true,
    slot_open_now: true,
    slot_start_utc: "2026-06-16T04:00:00Z",
    slot_end_utc: "2026-06-16T06:00:00Z",
    drying_readiness_status: "ready",
    drying_room_temp_c: 19.0,
    drying_room_rh_pct: 58.0,
    harvest_slot_entity_id: "binary_sensor.flower_tent_1_harvest_slot_open",
    ...overrides,
  };
}

function makeShift(overrides: Partial<LightsOnShiftPayload> = {}): LightsOnShiftPayload {
  return {
    start_time: "06:00",
    current_time: "06:30",
    target_time: "08:00",
    max_minutes_per_day: 30,
    direction: "later",
    completed_steps: 1,
    total_steps: 4,
    ...overrides,
  };
}

describe("run-card metadata, config normalization, language fallback, and sizing", () => {
  it("exposes fresh stub config, config form, grid options, and bounded dynamic sizes", async () => {
    const meta = cardMeta("kraut-control-run-card");
    const stubA = KrautControlRunCard.getStubConfig();
    const stubB = KrautControlRunCard.getStubConfig();
    expect(stubA).toEqual(meta.stubConfig());
    expect(stubA).not.toBe(stubB);

    const form = KrautControlRunCard.getConfigForm() as {
      schema?: Array<{ name: string }>;
      computeLabel?: (field: { name: string }) => string;
    };
    expect(Array.isArray(form.schema)).toBe(true);
    expect(form.schema?.some((f) => f.name === "compact")).toBe(true);
    expect(form.schema?.some((f) => f.name === "navigation_path")).toBe(true);
    expect(typeof form.computeLabel).toBe("function");

    const card = new KrautControlRunCard();
    const gridA = card.getGridOptions();
    const gridB = card.getGridOptions();
    expect(gridA).toEqual(meta.gridOptions);
    expect(gridA).not.toBe(gridB);
    expect(card.getCardSize()).toBe(meta.cardSize);

    const { hass, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: makePayload({ found: false }),
    });
    await mountCard(card, { config: { growbox: "Flower Tent 1" }, hass });
    expect(card.getCardSize()).toBe(2);

    // Full mode: bare -> 3, akf only -> 4, tab content only -> 4, both -> 5
    pushEvent(
      makePayload({
        carbon_filter: null,
        energy: null,
        phase_plan: null,
        harvest_readiness: null,
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(3);

    pushEvent(
      makePayload({
        carbon_filter: makeAkf(),
        energy: null,
        phase_plan: null,
        harvest_readiness: null,
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(4);

    pushEvent(
      makePayload({
        carbon_filter: null,
        energy: null,
        phase_plan: makePlan(),
        harvest_readiness: null,
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(4);

    pushEvent(
      makePayload({
        carbon_filter: makeAkf(),
        energy: null,
        phase_plan: null,
        harvest_readiness: makeHarvest(),
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(5);

    // Compact mode: bare -> 2, drying/curing ignores phase_plan -> 2, veg phase_plan -> 3, energy -> 3, both + akf -> 4
    card.setConfig({ growbox: "Flower Tent 1", compact: true });
    pushEvent(
      makePayload({
        phase: "curing",
        carbon_filter: null,
        energy: null,
        phase_plan: makePlan(),
        harvest_readiness: null,
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(2);

    pushEvent(
      makePayload({
        phase: "early_veg",
        carbon_filter: null,
        energy: null,
        phase_plan: makePlan(),
        harvest_readiness: null,
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(3);

    pushEvent(
      makePayload({
        phase: "drying",
        carbon_filter: makeAkf(),
        energy: makeEnergy(),
        phase_plan: null,
        harvest_readiness: null,
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(4);
  });

  it("normalizes invalid configs, ignores whitespace-only target edits, and forwards resolved lang to identity header", async () => {
    const seenLanguages: string[] = [];
    const card = await mountCard(KrautControlRunCard, { settle: false });

    // Defensive non-object / array configs never throw
    card.setConfig(null as unknown as RunCardConfig);
    card.setConfig([] as unknown as RunCardConfig);
    card.setConfig("invalid" as unknown as RunCardConfig);
    card.setConfig({ growbox: "Flower Tent 1", language: "   " });

    const pushRef: { cb: ((p: RunOverviewPayload) => void) | null } = { cb: null };
    const { hass } = createMockHass<RunOverviewPayload>({
      language: undefined,
      locale: { language: "   " },
      subscribe: {
        subscribeMessage: async (cb, msg) => {
          seenLanguages.push(String(msg.language ?? ""));
          pushRef.cb = cb as (p: RunOverviewPayload) => void;
          pushRef.cb(
            makePayload({
              language: "de",
              run_day: 1200,
              phase_day: 1050,
              journal_entry_count: 1500,
              journal_photo_count: 2500,
              energy: null,
              phase_plan: null,
              harvest_readiness: null,
            }),
          );
          return () => {};
        },
      },
    });
    card.hass = hass;
    await settle(card);

    // Falls back to data.language ("de") when config.language & hass locale are blank
    expect(seenLanguages[0]).toBe("en");
    const root = card.shadowRoot!;
    expect(root.querySelector('[data-day-btn="run_day"]')?.textContent).toContain("1.200");

    // Whitespace-only growbox/language edits do NOT resync subscription
    const countBefore = seenLanguages.length;
    card.setConfig({ growbox: "  Flower Tent 1  ", language: "  " });
    await settle(card);
    expect(seenLanguages.length).toBe(countBefore);

    // Explicit config.language ("de") overrides English payload.language in BOTH full and compact identity headers
    card.setConfig({ growbox: "Flower Tent 1", language: "de" });
    await settle(card);
    pushRef.cb?.(
      makePayload({
        language: "en",
        run_day: 1234,
        journal_entry_count: 1500,
        journal_photo_count: 2500,
        energy: null,
        phase_plan: null,
        harvest_readiness: null,
      }),
    );
    await settle(card);
    expect(root.querySelector('[data-day-btn="run_day"]')?.textContent).toContain("1.234");

    card.setConfig({ growbox: "Flower Tent 1", language: "de", compact: true });
    await settle(card);
    expect(root.querySelector('[data-day-btn="run_day"]')?.textContent).toContain("1.234");
    expect(root.querySelector('[data-compact-journal-counts="true"]')?.textContent).toContain(
      "1.500",
    );

    // Display-only setConfig with initial_tab pointing to an unavailable tab (no resync)
    // safely falls back to overview in render()
    card.setConfig({
      growbox: "Flower Tent 1",
      language: "de",
      compact: false,
      initial_tab: "energy",
    });
    await settle(card);
    expect(root.querySelector('[data-run-panel="overview"]')).not.toBeNull();
  });

  it("renders compact chrome for error/empty states, falls back blank empty_message, and hides mutations without target entities", async () => {
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Box A", compact: true, language: "en" },
      hass: {
        language: "en",
        states: {},
        callWS: async () => {
          throw new Error("boom_compact");
        },
      },
    });
    const root = card.shadowRoot!;
    expect(root.querySelector("ha-card.is-compact-run .kc-error-box")).not.toBeNull();

    // Whitespace-only empty_message falls back to localized not_found
    const { hass, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: makePayload({ found: false, empty_message: "   " }),
    });
    card.hass = hass;
    await settle(card);
    expect(root.querySelector("ha-card.is-compact-run .kc-empty-state")?.textContent).toContain(
      "Growbox not found",
    );

    // Full mode with whitespace-only entity IDs hides lifecycle block and mutation controls,
    // and live removal of target entities auto-closes open inline editors
    card.setConfig({ growbox: "Box A", compact: false, initial_tab: "plan", language: "en" });
    pushEvent(
      makePayload({
        phase: "late_flower",
        phase_plan: makePlan(),
        harvest_readiness: makeHarvest(),
        lights_on_shift: makeShift(),
      }),
    );
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    requireEl<HTMLButtonElement>(root, '[data-harvest-target-toggle="true"]').click();
    requireEl<HTMLButtonElement>(root, '[data-trichome-log-toggle="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).not.toBeNull();

    // Removing target entities closes all editors and hides lifecycle/AKF reset controls
    pushEvent(
      makePayload({
        phase: "late_flower",
        phase_plan: makePlan(),
        harvest_readiness: makeHarvest(),
        lights_on_shift: makeShift(),
        entities: { status: "   ", growth_phase: "  " },
      }),
    );
    await settle(card);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).toBeNull();
    expect(root.querySelector('[data-harvest-target-editor="true"]')).toBeNull();
    expect(root.querySelector('[data-trichome-log-form="true"]')).toBeNull();
    expect(root.querySelector('[data-run-cancel-shift="true"]')).toBeNull();

    requireEl<HTMLButtonElement>(root, '[data-run-tab="overview"]').click();
    await settle(card);
    expect(root.querySelector('[data-lifecycle-block="true"]')).toBeNull();
    expect(root.querySelector('[data-lifecycle-action="reset_akf"]')).toBeNull();
  });
});

describe("run-card navigation path sanitization, tariff handoff, and compact fallbacks", () => {
  it("fail-closes unsafe compact navigation_path and journal_path values without leaking handoffs", async () => {
    const navPaths: string[] = [];
    const moreInfoEntities: string[] = [];
    const onLoc = (): void => {
      navPaths.push(window.location.pathname);
    };
    const onMoreInfo = (ev: Event): void => {
      moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    };
    window.addEventListener("location-changed", onLoc);
    window.addEventListener("hass-more-info", onMoreInfo);

    try {
      const base = makePayload({
        entry_id: "entry_nav",
        journal_path: "/kraut-control/safe-journal",
        phase_plan: makePlan({ active_phase_due: true, phase_plan_due_entity_id: "   " }),
        harvest_readiness: makeHarvest({
          harvest_slot_preference: "end_of_dark_period",
          harvest_slot_entity_id: "  ",
        }),
        energy: makeEnergy({
          run_cost_entity_id: "  ",
          run_energy_entity_id: "sensor.fallback_energy",
        }),
        entities: {
          status: "sensor.tent_status",
          growth_phase: "select.tent_phase",
          phase_day: "sensor.fallback_phase_day",
        },
      });
      const { hass, pushEvent } = createMockHass<RunOverviewPayload>({
        subscribe: true,
        payload: base,
      });
      const card = await mountCard(KrautControlRunCard, {
        config: { growbox: "Flower Tent 1", compact: true },
        hass,
      });
      const root = card.shadowRoot!;

      // Explicit unsafe navigation_path fails closed (does NOT fall back to data.journal_path)
      for (const badPath of UNSAFE_NAV_PATHS) {
        card.setConfig({ growbox: "Flower Tent 1", compact: true, navigation_path: badPath });
        await settle(card);
        expect(
          root.querySelector('button[data-run-head-nav="true"]'),
          `Unsafe config path "${badPath}" must not render journal nav button`,
        ).toBeNull();
      }

      // Non-string navigation_path fails closed and falls back to trimmed fallback entity more-info
      card.setConfig({
        growbox: "Flower Tent 1",
        compact: true,
        navigation_path: 42 as unknown as string,
      });
      await settle(card);
      expect(root.querySelector('button[data-run-head-nav="true"]')).toBeNull();
      requireEl<HTMLButtonElement>(root, '[data-phase-plan-due="true"] button').click();
      requireEl<HTMLButtonElement>(root, '[data-harvest-slot-alert="open"] button').click();
      requireEl<HTMLButtonElement>(root, '[data-overview-teaser="energy"]').click();
      expect(moreInfoEntities).toEqual([
        "sensor.fallback_phase_day",
        "sensor.fallback_phase_day",
        "sensor.fallback_energy",
      ]);
      expect(navPaths).toEqual([]);
      expect(consumeRunHandoff("entry_nav")).toBeNull();

      // Omitting navigation_path sanitizes payload.journal_path fail-closed
      card.setConfig({ growbox: "Flower Tent 1", compact: true });
      for (const badPath of UNSAFE_NAV_PATHS) {
        pushEvent({ ...base, journal_path: badPath });
        await settle(card);
        expect(
          root.querySelector('button[data-run-head-nav="true"]'),
          `Unsafe journal_path "${badPath}" must fail closed`,
        ).toBeNull();
      }

      // Safe relative journal_path with blank entry_id navigates cleanly without entryId in handoff
      pushEvent({ ...base, entry_id: "   ", journal_path: "  tent-journal  " });
      await settle(card);
      requireEl<HTMLButtonElement>(root, 'button[data-run-head-nav="true"]').click();
      expect(navPaths.at(-1)?.endsWith("/tent-journal")).toBe(true);
      requireEl<HTMLButtonElement>(root, '[data-overview-teaser="energy"]').click();
      expect(consumeRunHandoff()).toEqual({ tab: "energy", scrollTo: "energy" });
    } finally {
      window.removeEventListener("location-changed", onLoc);
      window.removeEventListener("hass-more-info", onMoreInfo);
    }
  });

  it("sanitizes Energy tab settings_path fail-closed and respects admin gating", async () => {
    const navPaths: string[] = [];
    const onLoc = (): void => {
      navPaths.push(window.location.pathname);
    };
    window.addEventListener("location-changed", onLoc);

    try {
      const base = makePayload({
        entry_id: "entry_tariff",
        settings_path: "/kraut-control/settings",
        energy: makeEnergy(),
      });
      const { hass, pushEvent } = createMockHass<RunOverviewPayload>({
        subscribe: true,
        user: { is_admin: true },
        payload: base,
      });
      const card = await mountCard(KrautControlRunCard, {
        config: { growbox: "Flower Tent 1", initial_tab: "energy" },
        hass,
      });
      const root = card.shadowRoot!;

      // Admin + safe settings_path exposes tariff edit CTA and queues scoped settings handoff
      const tariffBtn = requireEl<HTMLButtonElement>(root, '[data-action="edit-tariff"]');
      tariffBtn.click();
      expect(navPaths.at(-1)).toBe("/kraut-control/settings");
      expect(consumeSettingsHandoff()).toEqual({
        scopeId: "entry_tariff",
        groupKey: "auxiliary_safety",
        rowKey: "electricity_price_per_kwh",
      });

      // Blank entry_id omits scopeId cleanly
      pushEvent({ ...base, entry_id: "   " });
      await settle(card);
      requireEl<HTMLButtonElement>(root, '[data-action="edit-tariff"]').click();
      expect(consumeSettingsHandoff()).toEqual({
        groupKey: "auxiliary_safety",
        rowKey: "electricity_price_per_kwh",
      });

      // Unsafe settings_path hides tariff CTA fail-closed
      for (const badPath of UNSAFE_NAV_PATHS) {
        pushEvent({ ...base, settings_path: badPath });
        await settle(card);
        expect(
          root.querySelector('[data-action="edit-tariff"]'),
          `Unsafe settings_path "${badPath}" must hide edit-tariff button`,
        ).toBeNull();
      }

      // Non-admin user hides tariff CTA even with safe settings_path
      pushEvent({ ...base, settings_path: "/kraut-control/settings" });
      await settle(card);
      expect(root.querySelector('[data-action="edit-tariff"]')).not.toBeNull();

      card.hass = createMockHass<RunOverviewPayload>({
        subscribe: true,
        user: { is_admin: false },
        payload: base,
      }).hass;
      await settle(card);
      expect(root.querySelector('[data-action="edit-tariff"]')).toBeNull();
    } finally {
      window.removeEventListener("location-changed", onLoc);
    }
  });
});

describe("run-card phase plan editor: parsePhasePlanDaysDraft, Object.hasOwn, clamping, and race guards", () => {
  it("handles prototype-keyed phases safely, clamps non-finite/out-of-range drafts on blur, and uses finite fallback on save", async () => {
    const planItems: RunPhasePlanItem[] = [
      {
        phase: "seedling",
        label: "Seedling",
        planned_days: Number.NaN,
        actual_days: 5,
        status: "completed",
        is_custom: false,
        due: false,
      },
      {
        phase: "toString",
        label: "Proto ToString",
        planned_days: 500,
        actual_days: null,
        status: "upcoming",
        is_custom: false,
        due: false,
      },
      {
        phase: "constructor",
        label: "Proto Constructor",
        planned_days: 0,
        actual_days: null,
        status: "upcoming",
        is_custom: false,
        due: false,
      },
      {
        phase: "__proto__",
        label: "Proto Dunder",
        planned_days: 14.6,
        actual_days: null,
        status: "upcoming",
        is_custom: false,
        due: false,
      },
      // Malformed items skipped cleanly
      null as unknown as RunPhasePlanItem,
      {
        phase: "   ",
        label: "Blank",
        planned_days: 10,
        actual_days: null,
        status: "upcoming",
        is_custom: false,
        due: false,
      },
    ];
    const base = makePayload({
      phase_plan: makePlan({ items: planItems }),
    });
    const { hass, serviceCalls, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: base,
    });
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", initial_tab: "plan" },
      hass,
    });
    const root = card.shadowRoot!;

    // Open editor: planned_days clamped cleanly (NaN->1, 500->365, 0->1, 14.6->15)
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);

    const seedlingIn = requireEl<HTMLInputElement>(root, '[data-plan-input="seedling"]');
    const toStringIn = requireEl<HTMLInputElement>(root, '[data-plan-input="toString"]');
    const ctorIn = requireEl<HTMLInputElement>(root, '[data-plan-input="constructor"]');
    const protoIn = requireEl<HTMLInputElement>(root, '[data-plan-input="__proto__"]');
    expect(seedlingIn.value).toBe("1");
    expect(toStringIn.value).toBe("365");
    expect(ctorIn.value).toBe("1");
    expect(protoIn.value).toBe("15");

    // Leading-zero/padded draft normalizes cleanly on blur via parsePhasePlanDaysDraft
    seedlingIn.value = "021";
    seedlingIn.dispatchEvent(new Event("input"));
    await settle(card);
    seedlingIn.dispatchEvent(new FocusEvent("blur"));
    await settle(card);
    expect(seedlingIn.value).toBe("21");

    // Invalid decimal ("14.5"), scientific ("1e2"), and out-of-range ("400") fall back to clamped fallbackDays on blur
    toStringIn.value = "14.5";
    toStringIn.dispatchEvent(new Event("input"));
    await settle(card);
    toStringIn.dispatchEvent(new FocusEvent("blur"));
    await settle(card);
    expect(toStringIn.value).toBe("365");

    ctorIn.value = "1e2";
    ctorIn.dispatchEvent(new Event("input"));
    await settle(card);
    ctorIn.dispatchEvent(new FocusEvent("blur"));
    await settle(card);
    expect(ctorIn.value).toBe("1");

    // Live push adds a new phase NOT yet in _planDraft: blur is a no-op and save uses finite clamped fallback
    pushEvent(
      makePayload({
        phase_plan: makePlan({
          items: [
            ...planItems,
            {
              phase: "late_flower",
              label: "Late Flower",
              planned_days: 28,
              actual_days: null,
              status: "upcoming",
              is_custom: false,
              due: false,
            },
          ],
        }),
      }),
    );
    await settle(card);
    const lateFlowerIn = requireEl<HTMLInputElement>(root, '[data-plan-input="late_flower"]');
    const reqSpy = vi.spyOn(card, "requestUpdate");
    lateFlowerIn.dispatchEvent(new FocusEvent("blur"));
    expect(reqSpy).not.toHaveBeenCalled();
    reqSpy.mockRestore();

    // Save sends own properties safely without polluting Object.prototype
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-save="true"]').click();
    await settle(card);
    expect(serviceCalls).toHaveLength(1);
    const sent = serviceCalls[0].serviceData ?? {};
    expect(Object.getPrototypeOf(sent)).toBe(Object.prototype);
    expect(Object.hasOwn(sent, "__proto__")).toBe(true);
    expect(sent.seedling).toBe(21);
    expect(sent.toString).toBe(365);
    expect(sent.constructor).toBe(1);
    expect(sent.late_flower).toBe(28);
    for (const key of OBJECT_PROTOTYPE_KEYS) {
      expect(Object.hasOwn(Object.prototype, key)).toBe(true);
    }
  });

  it("guards invalid drafts, empty plans, reset/save concurrency, and closing editor while reset_plan is idle vs busy", async () => {
    const svc: { release: (() => void) | null } = { release: null };
    const base = makePayload({ phase_plan: makePlan() });
    const { hass, serviceCalls, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: base,
      callService: () =>
        new Promise<void>((res) => {
          svc.release = res;
        }),
    });
    const card: KrautControlRunCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", initial_tab: "plan" },
      hass,
    });
    const root = card.shadowRoot!;

    // 1) Closing editor while idle reset_plan confirm is open closes reset_plan
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-reset="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-confirm-action="reset_plan"]')).not.toBeNull();
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-confirm-action="reset_plan"]')).toBeNull();

    // 2) Saving plan while reset_plan confirm bar is open closes reset_plan on success
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-reset="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-save="true"]').click();
    await settle(card);
    expect(serviceCalls).toHaveLength(1);
    expect(serviceCalls[0].serviceData).toEqual({ seedling: 14, early_veg: 15 });

    // While _savingPlan is in flight, confirming reset_plan is blocked (prevents race)
    const confirmResetBtn = requireEl<HTMLButtonElement>(root, '[data-confirm-yes="reset_plan"]');
    confirmResetBtn.click();
    await settle(card);
    expect(serviceCalls).toHaveLength(1);

    svc.release?.();
    await settle(card);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).toBeNull();
    expect(root.querySelector('[data-confirm-action="reset_plan"]')).toBeNull();

    // 3) Closing editor while reset_plan is IN FLIGHT keeps the in-flight confirm bar visible
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-reset="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-confirm-yes="reset_plan"]').click();
    await settle(card);
    expect(serviceCalls).toHaveLength(2);
    // Attempting to save while reset_plan is in flight is blocked
    const saveForm = requireEl<HTMLFormElement>(root, '[data-phase-plan-editor="true"]');
    saveForm.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(serviceCalls).toHaveLength(2);

    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).toBeNull();
    expect(root.querySelector('[data-confirm-action="reset_plan"]')).not.toBeNull();
    svc.release?.();
    await settle(card);

    // 4) Stale-DOM race: clearing draft to invalid value or removing plan items right before save aborts fail-closed
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    const saveBtn = requireEl<HTMLButtonElement>(root, '[data-phase-plan-save="true"]');
    const seedlingIn = requireEl<HTMLInputElement>(root, '[data-plan-input="seedling"]');
    // Mutate draft synchronously without awaiting Lit re-render so saveBtn is still enabled in DOM
    seedlingIn.value = "999";
    seedlingIn.dispatchEvent(new Event("input"));
    saveBtn.click();
    await settle(card);
    expect(serviceCalls).toHaveLength(2);

    // Restore valid draft, then push non-array items -> editor auto-closes
    seedlingIn.value = "14";
    seedlingIn.dispatchEvent(new Event("input"));
    await settle(card);
    const validSaveBtn = requireEl<HTMLButtonElement>(root, '[data-phase-plan-save="true"]');
    pushEvent(
      makePayload({
        phase_plan: makePlan({ items: null as unknown as RunPhasePlanItem[] }),
      }),
    );
    // Click stale save button before Lit removes the form
    validSaveBtn.click();
    await settle(card);
    expect(serviceCalls).toHaveLength(2);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).toBeNull();

    // Stale toggle click after pushEvent removed valid plan items aborts cleanly
    pushEvent(base);
    await settle(card);
    const staleToggleBtn = requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]');
    pushEvent(makePayload({ phase_plan: makePlan({ items: [] }) }));
    staleToggleBtn.click();
    await settle(card);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).toBeNull();

    // Direct re-entry guard when _savePhasePlan runs with missing hass
    pushEvent(base);
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    const staleSave2 = requireEl<HTMLButtonElement>(root, '[data-phase-plan-save="true"]');
    card.hass = null;
    staleSave2.click();
    await settle(card);
    expect(serviceCalls).toHaveLength(2);
  });
});

describe("run-card harvest readiness & trichome finite numeric guards and races", () => {
  it("guards expected_harvest_day, run_day, malformed slot_preference, and stale/concurrent submits", async () => {
    const svc: { release: (() => void) | null } = { release: null };
    const base = makePayload({
      run_day: Number.NaN,
      harvest_readiness: makeHarvest({
        expected_harvest_day: Number.NaN,
        harvest_slot_preference: "unknown_pref" as HarvestSlotPreference,
      }),
    });
    const { hass, serviceCalls, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: base,
      callService: () =>
        new Promise<void>((res) => {
          svc.release = res;
        }),
    });
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", initial_tab: "plan" },
      hass,
    });
    const root = card.shadowRoot!;

    // 1) NaN expected_harvest_day opens empty draft; closing toggles back to toggle button
    const targetToggle = requireEl<HTMLButtonElement>(root, '[data-harvest-target-toggle="true"]');
    targetToggle.click();
    await settle(card);
    const targetIn = requireEl<HTMLInputElement>(root, '[data-harvest-target-input="true"]');
    expect(targetIn.value).toBe("");
    targetToggle.click();
    await settle(card);
    expect(root.querySelector('[data-harvest-target-editor="true"]')).toBeNull();
    expect(root.activeElement).toBe(targetToggle);

    // 2) Zero / negative / Infinity expected_harvest_day -> ""; positive float 63.6 -> "64"
    for (const badDay of [0, -10, Number.POSITIVE_INFINITY, null]) {
      pushEvent(
        makePayload({
          harvest_readiness: makeHarvest({ expected_harvest_day: badDay }),
        }),
      );
      await settle(card);
      requireEl<HTMLButtonElement>(root, '[data-harvest-target-toggle="true"]').click();
      await settle(card);
      expect(requireEl<HTMLInputElement>(root, '[data-harvest-target-input="true"]').value).toBe(
        "",
      );
      requireEl<HTMLButtonElement>(root, '[data-harvest-target-toggle="true"]').click();
      await settle(card);
    }

    pushEvent(
      makePayload({
        run_day: Number.NaN,
        harvest_readiness: makeHarvest({
          expected_harvest_day: 63.6,
          harvest_slot_preference: "unknown_pref" as HarvestSlotPreference,
        }),
      }),
    );
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-harvest-target-toggle="true"]').click();
    await settle(card);
    const roundedIn = requireEl<HTMLInputElement>(root, '[data-harvest-target-input="true"]');
    expect(roundedIn.value).toBe("64");

    // Stale invalid submit before Lit disables save button aborts cleanly
    const targetSaveBtn = requireEl<HTMLButtonElement>(root, '[data-harvest-target-save="true"]');
    roundedIn.value = "10";
    roundedIn.dispatchEvent(new Event("input"));
    targetSaveBtn.click();
    await settle(card);
    expect(serviceCalls).toHaveLength(0);

    // Malformed harvest_slot_preference normalizes to "any_time" (clicking any_time is a no-op)
    requireEl<HTMLButtonElement>(root, '[data-harvest-slot-pref="any_time"]').click();
    await settle(card);
    expect(serviceCalls).toHaveLength(0);

    // Clicking end_of_dark_period starts _savingHarvest; concurrent click is ignored
    const endDarkBtn = requireEl<HTMLButtonElement>(
      root,
      '[data-harvest-slot-pref="end_of_dark_period"]',
    );
    endDarkBtn.click();
    endDarkBtn.click();
    expect(serviceCalls).toHaveLength(1);
    svc.release?.();
    await settle(card);

    // 3) Trichome logger: toggle close restores focus; NaN/0/Infinity run_day falls back to day 1
    const triToggle = requireEl<HTMLButtonElement>(root, '[data-trichome-log-toggle="true"]');
    triToggle.click();
    await settle(card);
    triToggle.click();
    await settle(card);
    expect(root.activeElement).toBe(triToggle);

    triToggle.click();
    await settle(card);
    const triForm = requireEl<HTMLFormElement>(root, '[data-trichome-log-form="true"]');
    // Stale invalid split before Lit re-renders aborts cleanly
    const triClear = requireEl<HTMLInputElement>(root, '[data-trichome-input="clear"]');
    triClear.value = "99";
    triClear.dispatchEvent(new Event("input"));
    triForm.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(serviceCalls).toHaveLength(1);

    // Valid split with NaN run_day interpolates fallback day "1" (never "NaN") and blocks concurrent submit
    triClear.value = "10";
    triClear.dispatchEvent(new Event("input"));
    await settle(card);
    triForm.dispatchEvent(new Event("submit", { cancelable: true }));
    triForm.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(serviceCalls).toHaveLength(2);
    expect(String(serviceCalls[1].serviceData?.content ?? "")).toContain("Day 1");
    expect(String(serviceCalls[1].serviceData?.content ?? "")).not.toContain("NaN");
    svc.release?.();
    await settle(card);

    // 4) Stale harvest toggle / slot click after harvest_readiness disappears aborts cleanly,
    //    and live push removing harvest_readiness closes open editors and clears draft
    const staleTargetToggle = requireEl<HTMLButtonElement>(
      root,
      '[data-harvest-target-toggle="true"]',
    );
    const staleSlotBtn = requireEl<HTMLButtonElement>(
      root,
      '[data-harvest-slot-pref="end_of_dark_period"]',
    );
    requireEl<HTMLButtonElement>(root, '[data-trichome-log-toggle="true"]').click();
    await settle(card);
    pushEvent(makePayload({ harvest_readiness: null, phase_plan: makePlan() }));
    staleTargetToggle.click();
    staleSlotBtn.click();
    await settle(card);
    expect(serviceCalls).toHaveLength(2);
    expect(root.querySelector('[data-harvest-target-editor="true"]')).toBeNull();
    expect(root.querySelector('[data-trichome-log-form="true"]')).toBeNull();
  });
});

describe("run-card confirmation reconciliation, multi-client races, hass=null, and async concurrency", () => {
  it("reconciles NaN/non-finite wear_hours, missing plan/shift, vanished Plan harvest button, and run_id switches", async () => {
    const base = makePayload({
      run_id: "run-10",
      phase: "late_flower",
      carbon_filter: makeAkf({ wear_hours: 1200 }),
      phase_plan: makePlan(),
      harvest_readiness: makeHarvest(),
      lights_on_shift: makeShift(),
    });
    const { hass, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: base,
    });
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1" },
      hass,
    });
    const root = card.shadowRoot!;

    // 1) reset_akf closes on NaN, Infinity, negative wear_hours, or missing carbon_filter
    for (const badWear of [Number.NaN, Number.POSITIVE_INFINITY, -5, 0]) {
      pushEvent(base);
      await settle(card);
      requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="reset_akf"]').click();
      await settle(card);
      expect(root.querySelector('[data-confirm-action="reset_akf"]')).not.toBeNull();
      pushEvent({ ...base, carbon_filter: makeAkf({ wear_hours: badWear }) });
      await settle(card);
      expect(
        root.querySelector('[data-confirm-action="reset_akf"]'),
        `wear_hours=${String(badWear)} must close reset_akf confirm`,
      ).toBeNull();
    }

    // 2) cancel_shift closes when lights_on_shift disappears, stays open on run_id change
    pushEvent(base);
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-run-cancel-shift="true"]').click();
    await settle(card);
    pushEvent({ ...base, run_id: "run-11" });
    await settle(card);
    expect(root.querySelector('[data-confirm-action="cancel_shift"]')).not.toBeNull();
    pushEvent({ ...base, run_id: "run-11", lights_on_shift: null });
    await settle(card);
    expect(root.querySelector('[data-confirm-action="cancel_shift"]')).toBeNull();

    // 3) reset_plan closes when phase_plan disappears
    pushEvent({ ...base, run_id: "run-11" });
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-run-tab="plan"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-reset="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-confirm-action="reset_plan"]')).not.toBeNull();
    pushEvent({ ...base, run_id: "run-11", phase_plan: null });
    await settle(card);
    expect(root.querySelector('[data-confirm-action="reset_plan"]')).toBeNull();

    // 4) finish_drying opened on Plan tab closes when harvest_readiness disappears (even if phase_plan stays)
    pushEvent({ ...base, run_id: "run-11" });
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-harvest-finish-btn="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-confirm-action="finish_drying"]')).not.toBeNull();
    pushEvent({ ...base, run_id: "run-11", harvest_readiness: null });
    await settle(card);
    expect(root.querySelector('[data-confirm-action="finish_drying"]')).toBeNull();

    // 5) Multi-client race: run-scoped finish_drying closes if run_id advances to a brand-new run
    pushEvent({ ...base, run_id: "run-11" });
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-run-tab="overview"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="finish_drying"]').click();
    await settle(card);
    expect(root.querySelector('[data-confirm-action="finish_drying"]')).not.toBeNull();
    pushEvent({ ...base, run_id: "run-12", phase: "seedling" });
    await settle(card);
    expect(root.querySelector('[data-confirm-action="finish_drying"]')).toBeNull();

    // 6) Whitespace-only target entities close pending confirm
    requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="start_new"]').click();
    await settle(card);
    pushEvent({
      ...base,
      run_id: "run-12",
      entities: { status: "   ", growth_phase: "  " },
    });
    await settle(card);
    expect(root.querySelector('[data-confirm-action="start_new"]')).toBeNull();
  });

  it("guards busy confirm re-entry, stale dry-yield submit, config growbox fallback, and hass=null teardown", async () => {
    const svc: {
      resolve: (() => void) | null;
      reject: ((err: Error) => void) | null;
    } = { resolve: null, reject: null };
    const base = makePayload({
      growbox: "   ",
      run_id: "   ",
      phase: "drying",
      harvest_readiness: null,
      lights_on_shift: makeShift(),
    });
    const { hass, serviceCalls } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: base,
      callService: () =>
        new Promise<void>((res, rej) => {
          svc.resolve = res;
          svc.reject = rej;
        }),
    });
    const card: KrautControlRunCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Config Tent" },
      hass,
    });
    const root = card.shadowRoot!;

    // 1) Stale invalid dry-yield submit before Lit disables confirm button aborts cleanly
    requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="finish_curing"]').click();
    await settle(card);
    const yieldIn = requireEl<HTMLInputElement>(root, '[data-dry-yield-input="true"]');
    const confirmCuring = requireEl<HTMLButtonElement>(root, '[data-confirm-yes="finish_curing"]');
    yieldIn.value = "-9";
    yieldIn.dispatchEvent(new Event("input"));
    confirmCuring.click();
    expect(serviceCalls).toHaveLength(0);

    // 2) Valid confirm starts busy state; attempting to request another confirm or double-confirm is blocked
    yieldIn.value = "";
    yieldIn.dispatchEvent(new Event("input"));
    await settle(card);
    const confirmCuring2 = requireEl<HTMLButtonElement>(root, '[data-confirm-yes="finish_curing"]');
    const startNewBtn = requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="start_new"]');
    const toastMessages: string[] = [];
    card.addEventListener("hass-notification", (ev) => {
      toastMessages.push((ev as CustomEvent<{ message: string }>).detail.message);
    });
    confirmCuring2.click();
    // Stale DOM clicks before Lit disables buttons must be ignored
    startNewBtn.click();
    confirmCuring2.click();
    expect(serviceCalls).toHaveLength(1);
    expect(root.querySelector('[data-confirm-action="finish_curing"]')).not.toBeNull();

    svc.resolve?.();
    await settle(card);
    expect(toastMessages.at(-1)).toContain("Config Tent");

    // 3) Setting card.hass = null while service is in flight clears busy state, closes confirm,
    //    and ignores late promise resolution or rejection
    requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="start_new"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-confirm-yes="start_new"]').click();
    await settle(card);
    expect(serviceCalls).toHaveLength(2);
    const lateResolve = svc.resolve;
    card.hass = null;
    await settle(card);
    expect(card.hass).toBeNull();
    expect(root.querySelector('[data-confirm-action="start_new"]')).toBeNull();
    lateResolve?.();
    await settle(card);

    // Same for late rejection after hass = null
    card.hass = hass;
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="start_new"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-confirm-yes="start_new"]').click();
    await settle(card);
    const lateReject = svc.reject;
    card.hass = null;
    await settle(card);
    lateReject?.(new Error("late_after_null"));
    await settle(card);
    expect(root.querySelector("[data-action-error-scope]")).toBeNull();
  });
});

describe("run-card Escape keydown, focus management, handoffs, scroll events, watch keys, and SSR", () => {
  it("prioritizes focused inline editor on Escape, ignores modifiers/non-plan tabs, and handles stale error dismiss", async () => {
    const svc: { fail: (() => void) | null } = { fail: null };
    const base = makePayload({
      phase: "late_flower",
      phase_plan: makePlan(),
      harvest_readiness: makeHarvest(),
    });
    const { hass, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: base,
      callService: () =>
        new Promise<void>((res, rej) => {
          svc.fail = () => rej(new Error("forced_err"));
          void res;
        }),
    });
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", initial_tab: "plan" },
      hass,
    });
    const root = card.shadowRoot!;
    const haCard = requireEl<HTMLElement>(root, "ha-card");

    // Open all 3 inline editors on Plan tab
    requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]').click();
    requireEl<HTMLButtonElement>(root, '[data-harvest-target-toggle="true"]').click();
    requireEl<HTMLButtonElement>(root, '[data-trichome-log-toggle="true"]').click();
    await settle(card);

    // Non-Escape, defaultPrevented, isComposing, and modifier keys are ignored
    const ignoredEvents = [
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true, bubbles: true }),
      new KeyboardEvent("keydown", { key: "Escape", altKey: true, bubbles: true }),
      new KeyboardEvent("keydown", { key: "Escape", metaKey: true, bubbles: true }),
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
    ];
    for (const ev of ignoredEvents) {
      haCard.dispatchEvent(ev);
    }
    const prevented = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    prevented.preventDefault();
    haCard.dispatchEvent(prevented);
    await settle(card);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).not.toBeNull();
    expect(root.querySelector('[data-harvest-target-editor="true"]')).not.toBeNull();
    expect(root.querySelector('[data-trichome-log-form="true"]')).not.toBeNull();

    // Switching to Overview tab keeps hidden plan editors untouched on Escape
    requireEl<HTMLButtonElement>(root, '[data-run-tab="overview"]').click();
    await settle(card);
    haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-run-tab="plan"]').click();
    await settle(card);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).not.toBeNull();

    // Focus inside Plan editor -> Escape closes Plan editor first (not Trichomes)
    requireEl<HTMLInputElement>(root, '[data-plan-input="seedling"]').focus();
    haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-phase-plan-editor="true"]')).toBeNull();
    expect(root.querySelector('[data-harvest-target-editor="true"]')).not.toBeNull();
    expect(root.querySelector('[data-trichome-log-form="true"]')).not.toBeNull();

    // Focus inside Harvest Target editor -> Escape closes Harvest Target first
    requireEl<HTMLInputElement>(root, '[data-harvest-target-input="true"]').focus();
    haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-harvest-target-editor="true"]')).toBeNull();
    expect(root.querySelector('[data-trichome-log-form="true"]')).not.toBeNull();

    // Focus cleared (shadowRoot.activeElement === null) -> Escape falls back to Trichomes, then no-op when all closed
    (root.activeElement as HTMLElement | null)?.blur();
    haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-trichome-log-form="true"]')).toBeNull();

    // Escape when no editor is open does nothing
    const noopEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    haCard.dispatchEvent(noopEsc);
    expect(noopEsc.defaultPrevented).toBe(false);

    // Trigger error banner, then click stale dismiss button after a run_id change cleared _actionError
    requireEl<HTMLButtonElement>(root, '[data-harvest-slot-pref="end_of_dark_period"]').click();
    await settle(card);
    svc.fail?.();
    await settle(card);
    const dismissBtn = requireEl<HTMLButtonElement>(root, '[data-dismiss-action-error="true"]');
    pushEvent({ ...base, run_id: "run-stale-clear" });
    dismissBtn.click();
    await settle(card);
    expect(root.querySelector('[data-dismiss-action-error="true"]')).toBeNull();
  });

  it("handles run handoffs, scroll fallbacks, reduced motion, rejected updates, and scroll-to-run events", async () => {
    const base = makePayload({
      entry_id: "entry_scroll",
      phase_plan: makePlan(),
      harvest_readiness: makeHarvest(),
      energy: makeEnergy(),
      lights_on_shift: makeShift(),
    });
    const { hass, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: base,
    });

    // Queue handoff before mount so _reconcileOnData consumes it and scrolls to [data-run-section="energy"]
    requestRunHandoff({ entryId: "entry_scroll", tab: "energy", scrollTo: "energy" });
    const scrollIntoViewMock = vi.fn();
    const origScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      vi.stubGlobal("matchMedia", () => ({ matches: true }));
      const card = await mountCard(KrautControlRunCard, {
        config: { growbox: "Flower Tent 1" },
        hass,
      });
      const root = card.shadowRoot!;
      expect(root.querySelector('[data-run-panel="energy"]')).not.toBeNull();
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "auto", block: "center" });

      // Open tab-scoped confirm on Overview, then apply handoff to Plan -> closes confirm & switches tab
      requireEl<HTMLButtonElement>(root, '[data-run-tab="overview"]').click();
      await settle(card);
      requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="start_new"]').click();
      await settle(card);
      expect(root.querySelector('[data-confirm-action="start_new"]')).not.toBeNull();

      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      scrollIntoViewMock.mockClear();
      // Scroll to section missing on Plan tab ("akf") -> falls back to [data-run-panel="plan"]
      requestRunHandoff({ entryId: "entry_scroll", tab: "plan", scrollTo: "akf" });
      pushEvent({ ...base });
      await settle(card);
      expect(root.querySelector('[data-confirm-action="start_new"]')).toBeNull();
      expect(root.querySelector('[data-run-panel="plan"]')).not.toBeNull();
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });

      // Handoff with tab only (no scrollTo) and same activeTab leaves scroll untouched
      scrollIntoViewMock.mockClear();
      requestRunHandoff({ entryId: "entry_scroll", tab: "plan" });
      pushEvent({ ...base });
      await settle(card);
      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      // Reconnecting with cached data consumes a pending handoff in connectedCallback;
      // missing both section and panel falls back to scrolling `this`
      card.remove();
      requestRunHandoff({ entryId: "entry_scroll", scrollTo: "akf" });
      // Temporarily shadow querySelector to exercise fallback to `this`
      const qsSpy = vi.spyOn(root, "querySelector").mockReturnValue(null);
      document.body.appendChild(card);
      await settle(card);
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
      qsSpy.mockRestore();

      // Disconnecting while _scrollToSection is pending cancels scroll cleanly
      scrollIntoViewMock.mockClear();
      requestRunHandoff({ entryId: "entry_scroll", scrollTo: "plan" });
      pushEvent({ ...base });
      card.remove();
      await settle(card);
      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      // Rejected updateComplete during _scrollToSection never leaks unhandled rejection
      document.body.appendChild(card);
      await settle(card);
      const updateGetter = vi
        .spyOn(card, "updateComplete", "get")
        .mockReturnValue(Promise.reject(new Error("lit_update_aborted")));
      requestRunHandoff({ entryId: "entry_scroll", scrollTo: "plan" });
      pushEvent({ ...base });
      await new Promise<void>((res) => setTimeout(res, 10));
      updateGetter.mockRestore();

      // _onScrollToRun handles matching entryId, trimmed match, mismatch, reduced motion, and compact ignore
      scrollIntoViewMock.mockClear();
      dispatchScrollToRun("other_entry");
      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      dispatchScrollToRun("  entry_scroll  ");
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });

      scrollIntoViewMock.mockClear();
      vi.stubGlobal("matchMedia", () => ({ matches: true }));
      dispatchScrollToRun();
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "auto", block: "start" });

      // Compact mode ignores scroll-to-run events
      scrollIntoViewMock.mockClear();
      card.setConfig({ growbox: "Flower Tent 1", compact: true });
      await settle(card);
      dispatchScrollToRun("entry_scroll");
      expect(scrollIntoViewMock).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
    }
  });

  it("handles stale-DOM tab clicks/keydowns, prototype-safe watch keys, and SSR window guards", async () => {
    const base = makePayload({
      entry_id: "entry_watch",
      energy: makeEnergy({
        live_power_entity_id: "  ",
        power_sensor_entity_ids: ["", "constructor", "sensor.valid_power"],
      }),
      entities: {
        status: "sensor.tent_status",
        growth_phase: "select.tent_phase",
        phase_day: "toString",
        run_day: "   ",
        stability_score: "sensor.stability",
      },
    });
    const { hass, pushEvent } = createMockHass<RunOverviewPayload>({
      subscribe: true,
      payload: base,
    });
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1" },
      hass,
    });
    const root = card.shadowRoot!;

    // 1) Stale-DOM tab interactions right after pushEvent removes tabs or sets found:false
    const energyTabBtn = requireEl<HTMLButtonElement>(root, '[data-run-tab="energy"]');
    pushEvent({ ...base, energy: null, phase_plan: null, harvest_readiness: null });
    // Before settle, tab button is still mounted: clicking unavailable tab falls back to overview,
    // and keydown with <= 1 available tab returns cleanly
    energyTabBtn.click();
    energyTabBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-run-panel="overview"]')).not.toBeNull();

    pushEvent(base);
    await settle(card);
    const energyTabBtn2 = requireEl<HTMLButtonElement>(root, '[data-run-tab="energy"]');
    pushEvent({ found: false, language: "en" });
    energyTabBtn2.click();
    energyTabBtn2.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await settle(card);
    expect(root.querySelector(".kc-empty-state")).not.toBeNull();

    // 2) Fallback watch key handles prototype keys, non-object/array lights_on_shift, null attrs,
    //    non-array power_sensor_entity_ids, and missing hass.states without throwing
    let wsCalls = 0;
    const buildFallbackHass = (
      states: HomeAssistant["states"],
      payloadOverride: Partial<RunOverviewPayload> = {},
    ): HomeAssistant => ({
      language: "en",
      states,
      callWS: async <T>(): Promise<T> => {
        wsCalls += 1;
        return makePayload({
          ...base,
          ...payloadOverride,
        }) as T;
      },
    });
    const watchCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1" },
      hass: buildFallbackHass(undefined, { entry_id: "entry_watch_fallback" }),
    });
    expect(wsCalls).toBe(1);

    // Array lights_on_shift + missing phase_plan_due + non-array power_sensor_entity_ids
    watchCard.hass = buildFallbackHass(
      {
        "sensor.tent_status": {
          state: "ok",
          attributes: { lights_on_shift: ["not", "an", "object"] },
        },
        "sensor.valid_power": { state: "100" },
      },
      {
        entry_id: "entry_watch_fallback",
        energy: makeEnergy({
          live_power_entity_id: "  ",
          power_sensor_entity_ids: null as unknown as string[],
        }),
      },
    );
    await settle(watchCard);
    expect(wsCalls).toBe(2);

    // Shift object with null/undefined fields + prototype entity IDs never crash or leak Object.prototype
    watchCard.hass = buildFallbackHass(
      {
        "sensor.tent_status": {
          state: "ok",
          attributes: {
            phase_plan_due: null,
            lights_on_shift: { current_time: null, target_time: undefined },
          },
        },
      },
      { entry_id: "entry_watch_fallback" },
    );
    await settle(watchCard);
    expect(wsCalls).toBe(3);

    // Status attributes omitting lights_on_shift key completely
    watchCard.hass = buildFallbackHass(
      {
        "sensor.tent_status": {
          state: "ok",
          attributes: { phase_plan_due: true },
        },
      },
      { entry_id: "entry_watch_fallback" },
    );
    await settle(watchCard);
    expect(wsCalls).toBe(4);

    // 3) Duplicate connectedCallback & SSR (window === undefined) lifecycle safety
    const ssrCard = new KrautControlRunCard();
    ssrCard.setConfig({ growbox: "SSR Box" });
    const origWindow = globalThis.window;
    vi.stubGlobal("window", undefined);
    try {
      // Directly invoke lifecycle hooks under SSR (no window global)
      ssrCard.connectedCallback();
      ssrCard.disconnectedCallback();
    } finally {
      vi.stubGlobal("window", origWindow);
    }

    // Calling connectedCallback twice on a mounted card does not double-register or throw
    card.connectedCallback();
    expect(hasFullRunCard("entry_watch")).toBe(false);
  });
});
