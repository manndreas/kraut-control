/**
 * Real-Chromium Vitest Browser Mode tests for `custom:kraut-control-settings-card`,
 * `custom:kraut-control-run-card` (lifecycle, harvest readiness, phase plan, shift),
 * `custom:kraut-control-irrigation-card`, and `custom:kraut-control-curing-card`.
 */

import { describe, expect, it } from "vitest";

import { KrautControlCuringCard } from "../../src/cards/curing/curing-card.ts";
import { KrautControlIrrigationCard } from "../../src/cards/irrigation/irrigation-card.ts";
import { KrautControlRunCard } from "../../src/cards/run/run-card.ts";
import { KrautControlSettingsCard } from "../../src/cards/settings/settings-card.ts";
import type { CuringOverviewPayload, IrrigationOverviewPayload } from "../../src/types.ts";
import {
  createMockHass,
  makeCuringContainer,
  makeCuringDrying,
  makeCuringPayload,
  makeIrrigationPayload,
  makeIrrigationZone,
  makeRunCarbonFilter,
  makeRunEnergy,
  makeRunPayload,
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
} from "../fixtures/payloads.ts";
import {
  assertTooltipClearance,
  assertZeroOverflow,
  mountInWrapper,
  nextFrame,
  rectsOverlap,
  setupBrowserSuite,
  tipHitbox,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

const FIXED_NOW_ISO = "2026-06-15T12:00:00Z";
const FIXED_LAST_WATERED_ISO = "2026-06-15T11:15:00Z";
const FIXED_PULSE_ENDS_AT_ISO = "2026-06-15T12:01:25Z";

function requireShadowRoot(host: HTMLElement): ShadowRoot {
  const root = host.shadowRoot;
  if (!root) {
    throw new Error(`<${host.tagName.toLowerCase()}> shadowRoot is null`);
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

function requireById(root: ShadowRoot, id: string): HTMLElement {
  const el = root.getElementById(id);
  if (!el) {
    throw new Error(`Expected element with id "${id}"`);
  }
  return el;
}

function requireAttr(el: Element, name: string): string {
  const value = el.getAttribute(name);
  if (!value) {
    throw new Error(`Expected non-empty attribute "${name}" on <${el.tagName.toLowerCase()}>`);
  }
  return value;
}

describe("kraut-control-irrigation-card browser layout", () => {
  it("renders VWC bullet gauge, drift chips, inline confirm bar, and zero overflow at 412px/360px", async () => {
    const payload = makeIrrigationPayload({
      language: "de",
      phase_label: "Späte Blüte / Reife",
      server_now_utc: FIXED_NOW_ISO,
      zones: [
        makeIrrigationZone({
          zone_id: "z1",
          substrate_label: "Coco / Steinwolle",
          status_label: "Bereit",
          last_watered_iso: FIXED_LAST_WATERED_ISO,
          nutrient_drift: true,
          water_temp: {
            value: 25.6,
            min: 16.0,
            max: 24.0,
            unit: "°C",
            status: "high",
            entity_id: "sensor.coco_wtemp",
          },
          entities: {
            status: "sensor.coco_status",
            soil_moisture: "sensor.coco_vwc",
            daily_runtime: "sensor.coco_daily",
            water_now: "button.coco_water_now",
            reset_lockout: "button.coco_reset",
          },
        }),
        makeIrrigationZone({
          zone_id: "z2",
          name: "Living Soil Bed",
          substrate: "living_soil",
          substrate_label: "Living Soil",
          status: "locked_no_moisture_response",
          status_label: "Gesperrt (kein Feuchteanstieg)",
          severity: "error",
          is_locked: true,
          lockout_reason: "kein Bodenfeuchte-Anstieg nach Bewässerung",
          last_watered_iso: null,
          vwc_pct: 41.0,
          target_vwc_band: [45, 56],
          daily_runtime_s: 150,
          daily_budget_pct: 83.3,
          pulse_seconds: 12,
          effective_pulse_seconds: 12,
          ec: null,
          ph: null,
          water_temp: null,
          entities: {
            status: "sensor.soil_status",
            soil_moisture: "sensor.soil_vwc",
            daily_runtime: "sensor.soil_daily",
            water_now: "button.soil_water_now",
            reset_lockout: "button.soil_reset",
          },
          can_water_now: false,
          can_reset_lockout: true,
        }),
      ],
    });

    const card = new KrautControlIrrigationCard();
    card.setConfig({ growbox: "Flower Tent 1", language: "de", show_header: false });
    const { wrapper, cleanup } = mountInWrapper(412, card);
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      language: "de",
      payload,
      subscribe: true,
    });

    try {
      card.hass = hass;
      await waitForShadow(card, ".irr-gauge-needle");

      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      // Real VWC gauge button, track & needle geometry + touch target heights
      const gaugeBtn = requireEl<HTMLButtonElement>(root, "button.irr-gauge");
      const track = requireEl<HTMLElement>(root, ".irr-gauge-track");
      const needle = requireEl<HTMLElement>(root, ".irr-gauge-needle");
      expect(gaugeBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      expect(track.getBoundingClientRect().width).toBeGreaterThan(200);
      expect(needle.getBoundingClientRect().width).toBeGreaterThanOrEqual(10);
      expect(
        requireEl<HTMLElement>(root, ".irr-vwc-btn").getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(28);
      expect(
        requireEl<HTMLElement>(root, ".irr-budget-btn").getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(28);
      expect(
        requireEl<HTMLElement>(root, '[data-chip="ec"]').getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(28);

      // Water now button meets >= 36px touch target, opens accessible inline confirm bar, and moves focus
      const waterBtn = requireEl<HTMLButtonElement>(root, '[data-water-now="z1"]');
      expect(waterBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(35);
      expect(waterBtn.getAttribute("aria-expanded")).toBe("false");
      waterBtn.click();
      await nextFrame(card);
      const confirmBar = requireEl<HTMLElement>(root, '[data-confirm-water="z1"]');
      expect(waterBtn.getAttribute("aria-expanded")).toBe("true");
      const labelledBy = requireAttr(confirmBar, "aria-labelledby");
      expect(requireById(root, labelledBy).textContent).toBeTruthy();
      expect(root.activeElement?.hasAttribute("data-confirm-cancel")).toBe(true);
      assertZeroOverflow(haCard);

      // Escape closes inline confirm bar and restores focus to trigger button
      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(root.querySelector('[data-confirm-water="z1"]')).toBeNull();
      expect(root.activeElement).toBe(waterBtn);

      // Lockout banner (capitalized DE reason) & drift chip (inline safe range) render cleanly
      const lockoutBanner = requireEl<HTMLElement>(root, '[data-lockout-banner="z2"]');
      expect(lockoutBanner.textContent).toContain("Kein Bodenfeuchte-Anstieg");
      const driftChip = requireEl<HTMLElement>(root, '[data-chip="water_temp"].is-drift');
      expect(driftChip.textContent).toContain("16,0–24,0");

      // 360px mobile baseline: zero horizontal overflow with open confirm bar
      wrapper.style.width = "360px";
      waterBtn.click();
      await nextFrame(card);
      assertZeroOverflow(haCard);

      // Push extreme 0% & 100% VWC needles + German active-pulsing header at 360px
      pushEvent({
        ...payload,
        server_now_utc: FIXED_NOW_ISO,
        zones: [
          {
            ...payload.zones[0],
            status: "pulsing",
            status_label: "Gießimpuls aktiv",
            severity: "active",
            is_pulsing: true,
            pulse_ends_at_iso: FIXED_PULSE_ENDS_AT_ISO,
            vwc_pct: 0,
            can_water_now: false,
            entities: { ...payload.zones[0].entities, actuator: "switch.coco_pump" },
          },
          { ...payload.zones[1], vwc_pct: 100 },
        ],
      });
      await nextFrame(card);
      assertZeroOverflow(haCard);

      for (const zid of ["z1", "z2"]) {
        const zTrack = requireEl<HTMLElement>(root, `[data-vwc-zone="${zid}"] .irr-gauge-track`);
        const zNeedle = requireEl<HTMLElement>(root, `[data-vwc-zone="${zid}"] .irr-gauge-needle`);
        const tRect = zTrack.getBoundingClientRect();
        const nRect = zNeedle.getBoundingClientRect();
        expect(nRect.left).toBeGreaterThanOrEqual(tRect.left - 1);
        expect(nRect.right).toBeLessThanOrEqual(tRect.right + 1);
      }

      // Verify zero hitbox overlap (including <kc-tooltip> 7px touch halo) at 360px & 412px
      pushEvent({
        ...payload,
        server_now_utc: FIXED_NOW_ISO,
        zones: [
          {
            ...payload.zones[0],
            status: "dark_window_blocked",
            status_label: "Wartet auf Tag-Gießfenster",
            severity: "info",
            is_pulsing: false,
            custom_vwc_override: true,
          },
        ],
      });
      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipClearance(`irrigation @ ${width}px`, root, 2);

        const vwcBtn = requireEl<HTMLElement>(root, ".irr-vwc-btn").getBoundingClientRect();
        const vwcTip = tipHitbox(requireEl<HTMLElement>(root, ".irr-vwc-target-wrap kc-tooltip"));
        const gBtn = requireEl<HTMLElement>(root, "button.irr-gauge").getBoundingClientRect();
        const darkTip = tipHitbox(requireEl<HTMLElement>(root, ".irr-state-line kc-tooltip"));
        const bBtn = requireEl<HTMLElement>(root, ".irr-budget-btn").getBoundingClientRect();

        expect(rectsOverlap(vwcBtn, gBtn)).toBe(false);
        expect(rectsOverlap(vwcTip, gBtn)).toBe(false);
        expect(rectsOverlap(vwcBtn, vwcTip)).toBe(false);
        expect(rectsOverlap(gBtn, darkTip)).toBe(false);
        expect(rectsOverlap(gBtn, bBtn)).toBe(false);
        expect(rectsOverlap(darkTip, bBtn)).toBe(false);
      }
    } finally {
      cleanup();
    }
  });
});

describe("kraut-control-curing-card browser layout", () => {
  it("renders 60/60 equilibrium, RH bullet gauges, legend, burp badge, and interactive picker with zero overflow at 360px", async () => {
    const baseDrying = makeCuringDrying({
      temp_check: {
        value: 19.2,
        band: [18, 20],
        unit: "°C",
        status: "ok",
        entity_id: "sensor.dry_temp",
      },
      rh_check: {
        value: 59.5,
        band: [55, 60],
        unit: "%",
        status: "ok",
        entity_id: "sensor.dry_rh",
      },
      equilibrium_entity_id: "binary_sensor.dry_eq",
    });
    const payload = makeCuringPayload({
      language: "de",
      entry_id: "e_dry",
      growbox: "Trockenzelt 60/60",
      phase_label: "Trocknung (60/60)",
      status_entity_id: "sensor.trockenzelt_status",
      journal_path: undefined,
      drying: baseDrying,
      containers: [
        makeCuringContainer({
          container_id: "jar1",
          name: "Glas 1 — Headbuds",
          last_burped_at: undefined,
          entities: {
            humidity: "sensor.jar1_rh",
            burp_needed: "binary_sensor.jar1_burp",
            temperature: "sensor.jar1_temp",
          },
        }),
        makeCuringContainer({
          container_id: "jar2",
          name: "Glas 2 — Popcorn",
          humidity_pct: 60.4,
          temperature_c: null,
          has_temp_sensor: false,
          burp_needed: false,
          rh_status: "in_band",
          last_burped_at: undefined,
          entities: {
            humidity: "sensor.jar2_rh",
            burp_needed: "binary_sensor.jar2_burp",
            temperature: null,
          },
        }),
      ],
    });

    const { hass, serviceCalls, pushEvent } = createMockHass<CuringOverviewPayload>({
      language: "de",
      payload,
      subscribe: "microtask",
    });
    const card = new KrautControlCuringCard();
    card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: false });
    const { wrapper, cleanup } = mountInWrapper(372, card);

    try {
      card.hass = hass;
      await waitForShadow(card, ".cur-gauge-needle");

      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      // Real bullet-gauge track, too-dry zone, burp tick, and needle geometry
      const track = requireEl<HTMLElement>(root, ".cur-gauge .kc-gauge-track");
      const tooDryZone = requireEl<HTMLElement>(root, ".cur-gauge-too-dry");
      const burpTick = requireEl<HTMLElement>(root, ".cur-gauge-burp-tick");
      const needle = requireEl<HTMLElement>(root, ".cur-gauge-needle");
      expect(track.getBoundingClientRect().width).toBeGreaterThan(200);
      expect(tooDryZone.getBoundingClientRect().width).toBeGreaterThan(10);
      expect(burpTick.getBoundingClientRect().height).toBeGreaterThanOrEqual(12);
      expect(needle.getBoundingClientRect().width).toBeGreaterThanOrEqual(10);

      // Top-first burp alert banner, WCAG 2.5.8 touch targets, rest-visible drill icon, and zero hitbox overlaps
      expect(root.querySelector('[data-burp-banner="true"]')).not.toBeNull();
      const jar1Pill = requireEl<HTMLElement>(root, '[data-jar-status-pill="jar1"].is-warn');
      expect(jar1Pill.getAttribute("role")).toBeNull();
      expect(jar1Pill.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      const drillIcon = requireEl<HTMLElement>(jar1Pill, ".cur-drill-icon");
      expect(Number.parseFloat(getComputedStyle(drillIcon).opacity)).toBeGreaterThanOrEqual(0.7);
      expect(
        requireEl<HTMLElement>(root, '[data-jar-temp="jar1"]').getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(24);
      expect(
        requireEl<HTMLButtonElement>(
          root,
          '[data-jar-id="jar1"] button.cur-gauge',
        ).getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(24);

      const assertCuringHitboxes = (widthLabel: string) => {
        const eqBtn = requireEl<HTMLElement>(root, '[data-drying-eq-btn="true"]');
        const eqTipHost = requireEl<HTMLElement>(root, "kc-tooltip");
        expect(rectsOverlap(tipHitbox(eqTipHost), eqBtn.getBoundingClientRect(), 0.5)).toBe(false);
        assertTooltipClearance(`curing @ ${widthLabel}`, root, 1);

        const rhBtn = requireEl<HTMLElement>(root, '[data-jar-rh="jar1"]');
        const gaugeBtn = requireEl<HTMLElement>(root, '[data-jar-id="jar1"] button.cur-gauge');
        expect(rhBtn.getBoundingClientRect().bottom).toBeLessThanOrEqual(
          gaugeBtn.getBoundingClientRect().top + 0.5,
        );
        expect(gaugeBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      };
      wrapper.style.width = "412px";
      await nextFrame(card);
      assertCuringHitboxes("412px");
      wrapper.style.width = "372px";
      await nextFrame(card);

      const logBtn = requireEl<HTMLButtonElement>(root, '[data-log-burp="true"]');
      expect(logBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(34);
      logBtn.click();
      await nextFrame(card);
      expect(root.querySelector('[data-burp-panel="true"]')).not.toBeNull();
      assertZeroOverflow(haCard);

      requireEl<HTMLButtonElement>(root, '[data-burp-confirm="true"]').click();
      await nextFrame(card);
      expect(serviceCalls.length).toBe(1);
      expect(String(serviceCalls[0].serviceData?.content)).toContain("Glas 1 — Headbuds");
      expect(root.querySelector('[data-last-logged-hint="true"]')).not.toBeNull();

      expect(root.querySelector('[data-gauge-legend="true"]')).not.toBeNull();
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      assertCuringHitboxes("360px");

      // Open drying tooltip and dismiss with Escape inside real Chromium
      const dryingTip = requireEl<HTMLElement>(root, "kc-tooltip");
      const dryingTipBtn = requireEl<HTMLButtonElement>(
        requireShadowRoot(dryingTip),
        ".kc-tip-btn",
      );
      dryingTipBtn.click();
      await nextFrame(card);
      expect(dryingTip.hasAttribute("data-open")).toBe(true);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(dryingTip.hasAttribute("data-open")).toBe(false);

      // Reconfigure with show_header: true + decimal target bands + too_dry & unavailable jars at 360px
      const decimalPayload: CuringOverviewPayload = {
        ...payload,
        drying: {
          ...baseDrying,
          equilibrium_state: "reset_high_rh",
          canopy_rh_pct: 66.2,
          temp_check: {
            value: 19.5,
            band: [18.5, 20.5],
            unit: "°C",
            status: "ok",
            entity_id: "sensor.dry_temp",
          },
          rh_check: {
            value: 66.2,
            band: [55.5, 60.5],
            unit: "%",
            status: "high",
            entity_id: "sensor.dry_rh",
          },
        },
        containers: [
          {
            ...payload.containers[0],
            humidity_pct: 53.2,
            burp_needed: false,
            rh_status: "too_dry",
          },
          {
            ...payload.containers[1],
            humidity_pct: null,
            has_temp_sensor: true,
            temperature_c: null,
            burp_needed: false,
            rh_status: "unavailable",
          },
        ],
        burp_needed_count: 0,
      };
      card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: true });
      pushEvent(decimalPayload);
      await nextFrame(card);
      await waitForShadow(card, ".kc-card-header");
      await waitForShadow(card, ".cur-jar-hint");
      const haCard2 = requireEl<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard2);
      expect(root.querySelector(".cur-jar-hint")).not.toBeNull();

      requireEl<HTMLButtonElement>(root, '[data-log-burp="true"]').click();
      await nextFrame(card);
      const tooDryWarn = requireEl<HTMLElement>(root, '[data-burp-too-dry-warn="true"]');
      expect(tooDryWarn.querySelector(".kc-alert-body ha-icon")).not.toBeNull();
      expect(getComputedStyle(tooDryWarn).marginTop).toBe("0px");
      assertZeroOverflow(haCard2);
      requireEl<HTMLButtonElement>(root, '[data-burp-cancel="true"]').click();
      await nextFrame(card);

      card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: false });
      pushEvent({ ...decimalPayload, phase: "curing", phase_day: 12, drying: null });
      await nextFrame(card);
      await waitForShadow(card, '[data-curing-context="true"]');
      assertZeroOverflow(haCard2);
    } finally {
      cleanup();
    }
  });
});

describe("kraut-control-run-card browser layout & workflows", () => {
  it("renders stability, energy, AKF bar, tooltips, touch targets, and responsive layouts with zero overflow", async () => {
    const payload = makeRunPayload({
      language: "de",
      entry_id: "e_run",
      growbox: "Blütezelt 1",
      run_name: "Winter Northern Kraut #4",
      phase_label: "Späte Blüte / Reifung",
      stability_current_pct: 80.3,
      stability_level: "warn",
      limiting_factor: "temperature",
      energy: makeRunEnergy({
        assumed_remaining_days: 7,
        run_energy_entity_id: "sensor.run_e",
        lifetime_energy_entity_id: "sensor.tot_e",
        run_cost_entity_id: "sensor.run_c",
        projected_cost_entity_id: "sensor.proj_c",
      }),
      carbon_filter: makeRunCarbonFilter({
        wear_hours: 7650,
        wear_pct: 95.6,
        status: "replace",
        current_multiplier: 1.25,
        canopy_rh_pct: 65.0,
        entity_id: "sensor.t1_akf",
      }),
      entities: {
        status: "sensor.t1_status",
        growth_phase: "select.t1_phase",
        phase_day: "sensor.t1_pday",
        run_day: "sensor.t1_rday",
        stability_score: "sensor.t1_stab",
      },
      server_now_utc: undefined,
    });

    const card = new KrautControlRunCard();
    card.setConfig({ growbox: "Blütezelt 1", language: "de", show_header: true });
    const { wrapper, cleanup } = mountInWrapper(372, card);

    try {
      card.hass = createMockHass({ language: "de", payload }).hass;
      await waitForShadow(card, ".run-akf-track");

      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      const headerTitle = requireEl<HTMLElement>(root, ".kc-card-header .kc-card-title");
      expect(Number(getComputedStyle(headerTitle).fontWeight)).toBeGreaterThanOrEqual(600);

      expect(root.querySelector('[data-akf-alert="replace"]')).not.toBeNull();
      const dayBtn = requireEl<HTMLElement>(root, '[data-day-btn="run_day"]');
      const akfResetBtn = requireEl<HTMLElement>(root, '[data-lifecycle-action="reset_akf"]');
      const akfHoursBtn = requireEl<HTMLElement>(root, ".run-akf-hours-btn");
      expect(dayBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      expect(akfHoursBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      expect(akfResetBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);

      const runNameLeft = requireEl<HTMLElement>(root, ".run-name").getBoundingClientRect().left;
      const dayBtnStyle = getComputedStyle(dayBtn);
      const dayTextLeft =
        dayBtn.getBoundingClientRect().left + Number.parseFloat(dayBtnStyle.paddingLeft);
      expect(Math.abs(runNameLeft - dayTextLeft)).toBeLessThanOrEqual(1);

      const track = requireEl<HTMLElement>(root, ".run-akf-track");
      expect(track.getBoundingClientRect().width).toBeGreaterThan(100);

      akfResetBtn.click();
      await nextFrame(card);
      const akfBlock = requireEl<HTMLElement>(root, '[data-akf-block="true"]');
      expect(akfBlock.querySelector('[data-confirm-action="reset_akf"]')).not.toBeNull();
      assertZeroOverflow(haCard);

      const finishBtn = requireEl<HTMLButtonElement>(
        root,
        '[data-lifecycle-action="finish_drying"]',
      );
      finishBtn.click();
      await nextFrame(card);
      expect(root.querySelector('[data-confirm-action="finish_drying"]')).not.toBeNull();
      const cancelBtn = requireEl<HTMLButtonElement>(root, '[data-confirm-cancel="true"]');
      expect(root.activeElement).toBe(cancelBtn);

      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);

      const outsideFocus = document.createElement("button");
      document.body.appendChild(outsideFocus);
      outsideFocus.focus();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      outsideFocus.remove();
      expect(root.querySelector('[data-confirm-action="finish_drying"]')).toBeNull();
      expect(root.activeElement).toBe(finishBtn);

      expect(root.querySelector('[data-kpi="stability_current"] .run-open-icon')).not.toBeNull();
      expect(root.querySelector(".run-akf-hours-btn .run-open-icon")).not.toBeNull();

      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipClearance(`run overview @ ${width}px`, root, 1);
        const akfTip = tipHitbox(
          requireEl<HTMLElement>(root, '[data-akf-block="true"] kc-tooltip'),
        );
        const resetRect = requireEl<HTMLElement>(
          root,
          '[data-lifecycle-action="reset_akf"]',
        ).getBoundingClientRect();
        expect(rectsOverlap(akfTip, resetRect)).toBe(false);
      }

      requireEl<HTMLButtonElement>(root, '[data-overview-teaser="energy"]').click();
      await nextFrame(card);
      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipClearance(`run energy @ ${width}px`, root, 1);
        const energyTip = tipHitbox(
          requireEl<HTMLElement>(root, '[data-energy-block="true"] kc-tooltip'),
        );
        const wattBtn = requireEl<HTMLElement>(root, '[data-live-power="true"]');
        expect(wattBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
        expect(rectsOverlap(energyTip, wattBtn.getBoundingClientRect())).toBe(false);

        const costValTop = requireEl<HTMLElement>(
          root,
          '[data-kpi="run_cost"] .kc-kpi-val',
        ).getBoundingClientRect().top;
        const fcstValTop = requireEl<HTMLElement>(
          root,
          '[data-kpi="projected_cost"] .kc-kpi-val',
        ).getBoundingClientRect().top;
        expect(Math.abs(costValTop - fcstValTop)).toBeLessThanOrEqual(1);
      }

      wrapper.style.width = "250px";
      await nextFrame(card);
      const kpiGrid = requireEl<HTMLElement>(root, ".run-kpi-grid");
      expect(getComputedStyle(kpiGrid).gridTemplateColumns.trim().split(/\s+/).length).toBe(1);
      assertZeroOverflow(haCard);

      wrapper.style.width = "620px";
      await nextFrame(card);
      const energyGrid = requireEl<HTMLElement>(root, ".run-energy-grid");
      expect(getComputedStyle(energyGrid).gridTemplateColumns.trim().split(/\s+/).length).toBe(2);
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });

  it("renders Harvest Readiness UI with trichome logger and harvest-slot indicator cleanly at 820px and 360px", async () => {
    const payload = makeRunPayload({
      entry_id: "e_harvest",
      growbox: "Harvest Tent",
      run_id: "run-h1",
      run_name: "Autumn Harvest Run",
      phase_day: 18,
      run_day: 92,
      stability_current_pct: 91.5,
      stability_run_avg_pct: 93.2,
      limiting_factor: undefined,
      energy: undefined,
      carbon_filter: undefined,
      server_now_utc: undefined,
      harvest_readiness: {
        reference_basis: "flower_day",
        current_day: 60,
        window_start_day: 56,
        window_end_day: 66,
        expected_harvest_day: 63,
        window_status: "in_window",
        progress_pct: 95.2,
        trichome_count: 3,
        latest_trichomes: {
          clear_pct: 10,
          cloudy_pct: 75,
          amber_pct: 15,
          timestamp_utc: "2026-09-20T08:00:00+00:00",
          run_day: 91,
        },
        trichome_stage: "peak_window",
        estimated_days_to_target: 2,
        harvest_slot_preference: "end_of_dark_period",
        harvest_ready_marked: true,
        slot_available: true,
        slot_open_now: true,
        slot_start_utc: "2026-09-21T05:00:00+00:00",
        slot_end_utc: "2026-09-21T06:00:00+00:00",
        drying_readiness_status: "ready",
        drying_room_temp_c: 19.2,
        drying_room_rh_pct: 58.0,
        harvest_slot_entity_id: "binary_sensor.harvest_tent_slot",
      },
      entities: {
        status: "sensor.harvest_tent_status",
        growth_phase: "select.harvest_tent_phase",
        phase_day: "sensor.harvest_tent_pday",
        run_day: "sensor.harvest_tent_rday",
        stability_score: "sensor.harvest_tent_stab",
      },
    });

    const { hass, serviceCalls } = createMockHass({ payload });
    const card = new KrautControlRunCard();
    card.setConfig({ growbox: "Harvest Tent", language: "en", show_header: true });
    const { wrapper, cleanup } = mountInWrapper(820, card);

    try {
      card.hass = hass;
      const haCard = await waitForShadow<HTMLElement>(card, "ha-card");
      const root = requireShadowRoot(card);
      expect(root.querySelector('[data-harvest-slot-alert="open"]')).not.toBeNull();
      wrapper.style.width = "380px";
      await nextFrame(card);
      expect(haCard.getBoundingClientRect().height).toBeLessThan(600);
      wrapper.style.width = "820px";
      await nextFrame(card);

      const overviewTeaser = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-overview-teaser="harvest"]',
      );
      const stabBtn = requireEl<HTMLElement>(
        root,
        'button.kc-kpi-tile[data-kpi="stability_current"]',
      );
      const stabDiv = requireEl<HTMLElement>(root, 'div.kc-kpi-tile[data-kpi="stability_run_avg"]');
      const bValTop = requireEl<HTMLElement>(stabBtn, ".kc-kpi-val").getBoundingClientRect().top;
      const dValTop = requireEl<HTMLElement>(stabDiv, ".kc-kpi-val").getBoundingClientRect().top;
      expect(Math.abs(bValTop - dValTop)).toBeLessThanOrEqual(1);

      overviewTeaser.click();
      const harvestBlock = await waitForShadow<HTMLElement>(
        card,
        '[data-harvest-readiness="true"]',
      );
      expect(harvestBlock.querySelector('[data-harvest-window-status="in_window"]')).not.toBeNull();
      expect(harvestBlock.querySelector('[data-expected-harvest-day="63"]')).not.toBeNull();
      expect(harvestBlock.querySelector('[data-trichome-summary="true"]')).not.toBeNull();
      expect(harvestBlock.querySelector(".run-trichome-bar")).not.toBeNull();
      expect(harvestBlock.querySelector('[data-drying-readiness="ready"]')).not.toBeNull();
      expect(harvestBlock.querySelector('[data-harvest-slot-hint="open"]')).not.toBeNull();
      assertZeroOverflow(haCard);

      requireEl<HTMLButtonElement>(harvestBlock, '[data-trichome-log-toggle="true"]').click();
      requireEl<HTMLButtonElement>(harvestBlock, '[data-harvest-target-toggle="true"]').click();
      await nextFrame(card);
      expect(harvestBlock.querySelector('[data-trichome-log-form="true"]')).not.toBeNull();
      expect(harvestBlock.querySelector('[data-harvest-target-editor="true"]')).not.toBeNull();

      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);

      requireEl<HTMLButtonElement>(harvestBlock, '[data-harvest-slot-pref="any_time"]').click();
      await nextFrame(card);
      expect(serviceCalls).toContainEqual(
        expect.objectContaining({
          domain: "kraut_control",
          service: "update_run_metadata",
          serviceData: expect.objectContaining({ harvest_slot_preference: "any_time" }),
        }),
      );
      assertZeroOverflow(haCard);

      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(harvestBlock.querySelector('[data-harvest-target-editor="true"]')).toBeNull();
      expect(root.activeElement).toBe(
        requireEl<HTMLElement>(harvestBlock, '[data-harvest-target-toggle="true"]'),
      );
      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(harvestBlock.querySelector('[data-trichome-log-form="true"]')).toBeNull();
      expect(root.activeElement).toBe(
        requireEl<HTMLElement>(harvestBlock, '[data-trichome-log-toggle="true"]'),
      );

      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipClearance(`run harvest @ ${width}px`, root, 1);

        const harvestTip = tipHitbox(requireEl<HTMLElement>(harvestBlock, "kc-tooltip"));
        const harvestChipRect = requireEl<HTMLElement>(
          harvestBlock,
          "[data-harvest-window-status]",
        ).getBoundingClientRect();
        expect(rectsOverlap(harvestTip, harvestChipRect)).toBe(false);

        expect(
          requireEl<HTMLElement>(harvestBlock, ".run-sec-title").getBoundingClientRect().height,
        ).toBeLessThanOrEqual(24);
        const triTitleRect = requireEl<HTMLElement>(
          harvestBlock,
          ".run-trichome-title",
        ).getBoundingClientRect();
        const triBtnRect = requireEl<HTMLElement>(
          harvestBlock,
          '[data-trichome-log-toggle="true"]',
        ).getBoundingClientRect();
        expect(Math.abs(triTitleRect.top - triBtnRect.top)).toBeLessThanOrEqual(10);

        const runDayRect = requireEl<HTMLElement>(
          root,
          '[data-day-btn="run_day"]',
        ).getBoundingClientRect();
        const phaseDayRect = requireEl<HTMLElement>(
          root,
          '[data-day-btn="phase_day"]',
        ).getBoundingClientRect();
        expect(runDayRect.height).toBeGreaterThanOrEqual(28);
        expect(phaseDayRect.height).toBeGreaterThanOrEqual(28);
        expect(rectsOverlap(runDayRect, phaseDayRect)).toBe(false);
      }
    } finally {
      cleanup();
    }
  });

  it("renders active lights-on shift row and editable Phase Plan timeline with zero overflow at 360px", async () => {
    const payload = makeRunPayload({
      entry_id: "e_plan",
      growbox: "Plan Tent",
      run_id: "run-p1",
      run_name: "Planned Photoperiod Run",
      phase: "vegetative",
      phase_label: "Vegetative",
      phase_day: 29,
      run_day: 42,
      stability_current_pct: 94.0,
      stability_run_avg_pct: 92.5,
      limiting_factor: undefined,
      energy: undefined,
      carbon_filter: undefined,
      server_now_utc: undefined,
      lights_on_shift: {
        start_time: "06:00",
        current_time: "07:30",
        target_time: "09:00",
        max_minutes_per_day: 30,
        direction: "later",
        completed_steps: 3,
        total_steps: 6,
      },
      phase_plan: {
        total_planned_days: 105,
        is_custom: true,
        active_phase_due: true,
        active_planned_days: 28,
        items: [
          {
            phase: "seedling",
            label: "Seedling",
            planned_days: 14,
            actual_days: 13,
            status: "completed",
            is_custom: false,
            due: false,
          },
          {
            phase: "vegetative",
            label: "Vegetative",
            planned_days: 28,
            actual_days: 29,
            status: "active",
            is_custom: true,
            due: true,
          },
          {
            phase: "stretch",
            label: "Stretch",
            planned_days: 14,
            actual_days: null,
            status: "upcoming",
            is_custom: false,
            due: false,
          },
          {
            phase: "early_flower",
            label: "Early Flower",
            planned_days: 35,
            actual_days: null,
            status: "upcoming",
            is_custom: false,
            due: false,
          },
          {
            phase: "late_flower",
            label: "Late Flower",
            planned_days: 14,
            actual_days: null,
            status: "upcoming",
            is_custom: false,
            due: false,
          },
        ],
      },
      entities: {
        status: "sensor.plan_tent_status",
        growth_phase: "select.plan_tent_phase",
        phase_day: "sensor.plan_tent_pday",
        run_day: "sensor.plan_tent_rday",
        stability_score: "sensor.plan_tent_stab",
      },
    });

    const { hass, serviceCalls } = createMockHass({ payload });
    const card = new KrautControlRunCard();
    card.setConfig({ growbox: "Plan Tent", language: "en", show_header: true });
    const { wrapper, cleanup } = mountInWrapper(820, card);

    try {
      card.hass = hass;
      const shiftRow = await waitForShadow<HTMLElement>(card, '[data-run-lights-on-shift="true"]');
      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      expect(shiftRow.textContent).toContain("07:30");
      expect(shiftRow.textContent).toContain("09:00");
      expect(root.querySelector('[data-phase-plan-due="true"]')).not.toBeNull();
      assertZeroOverflow(haCard);

      requireEl<HTMLButtonElement>(root, '[data-run-tab="plan"]').click();
      const planBlock = await waitForShadow<HTMLElement>(card, '[data-phase-plan-block="true"]');
      expect(planBlock.querySelector(".run-plan-bar")).not.toBeNull();
      expect(planBlock.querySelectorAll("[data-plan-phase]").length).toBe(5);
      assertZeroOverflow(haCard);

      requireEl<HTMLButtonElement>(planBlock, '[data-phase-plan-toggle="true"]').click();
      await nextFrame(card);
      const editor = requireEl<HTMLElement>(planBlock, '[data-phase-plan-editor="true"]');

      const vegInput = requireEl<HTMLInputElement>(editor, '[data-plan-input="vegetative"]');
      vegInput.value = "35";
      vegInput.dispatchEvent(new Event("input"));
      await nextFrame(card);

      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);

      requireEl<HTMLButtonElement>(editor, '[data-phase-plan-save="true"]').click();
      await nextFrame(card);
      expect(serviceCalls).toContainEqual(
        expect.objectContaining({
          domain: "kraut_control",
          service: "set_phase_plan",
          serviceData: expect.objectContaining({ vegetative: 35 }),
        }),
      );

      requireEl<HTMLButtonElement>(shiftRow, '[data-run-cancel-shift="true"]').click();
      await nextFrame(card);
      expect(root.querySelector('[data-confirm-action="cancel_shift"]')).not.toBeNull();
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });

  it("renders Plan & harvest Finish run (Drying) inline confirm bar with zero overflow at 360px", async () => {
    const floweringPayload = makeRunPayload({
      phase: "late_flower",
      phase_label: "Late Flower / Ripening",
      harvest_readiness: {
        reference_basis: "flower_day",
        current_day: 63,
        window_start_day: 56,
        window_end_day: 70,
        expected_harvest_day: 63,
        window_status: "in_window",
        progress_pct: 90,
        trichome_count: 1,
        latest_trichomes: {
          clear_pct: 10,
          cloudy_pct: 75,
          amber_pct: 15,
          timestamp_utc: "2026-06-14T12:00:00+00:00",
          run_day: 84,
        },
        trichome_stage: "peak_window",
        estimated_days_to_target: 0,
        harvest_slot_preference: "any_time",
        harvest_ready_marked: true,
        slot_available: false,
        slot_open_now: false,
        drying_readiness_status: "ready",
        drying_room_temp_c: 19.0,
        drying_room_rh_pct: 58.0,
      },
      entities: {
        status: "sensor.flower_tent_status",
        growth_phase: "select.flower_tent_phase",
      },
    });
    const { hass } = createMockHass({ payload: floweringPayload });
    const card = new KrautControlRunCard();
    card.setConfig({ growbox: "Flower Tent 1", language: "en", show_header: true });
    const { cleanup } = mountInWrapper(360, card);
    try {
      card.hass = hass;
      const planTab = await waitForShadow<HTMLButtonElement>(card, '[data-run-tab="plan"]');
      planTab.click();
      const finishBtn = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-harvest-finish-btn="true"]',
      );
      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      finishBtn.click();
      const confirmBar = await waitForShadow<HTMLElement>(
        card,
        '[data-confirm-action="finish_drying"]',
      );
      expect(confirmBar.getAttribute("role")).toBe("alertdialog");
      expect(finishBtn.getAttribute("aria-expanded")).toBe("true");
      await nextFrame(card);
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });

  it("renders Finish drying optional Dry yield input (German comma valid + non-numeric invalid) with zero overflow at 360px", async () => {
    const dryingPayload = makeRunPayload({
      phase: "drying",
      phase_label: "Drying (60/60)",
      harvest_readiness: null,
      phase_plan: null,
      energy: null,
      carbon_filter: null,
      entities: {
        status: "sensor.dry_tent_status",
        growth_phase: "select.dry_tent_phase",
      },
    });
    const { hass, serviceCalls } = createMockHass({ payload: dryingPayload });
    const card = new KrautControlRunCard();
    card.setConfig({ growbox: "Dry Tent", language: "en", show_header: true });
    const { cleanup } = mountInWrapper(360, card);
    try {
      card.hass = hass;
      await waitForShadow<HTMLElement>(card, '[data-lifecycle-action="finish_curing"]');
      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      requireEl<HTMLButtonElement>(root, '[data-lifecycle-action="finish_curing"]').click();
      const input = await waitForShadow<HTMLInputElement>(card, "#run-dry-yield-input");
      await nextFrame(card);
      expect(input.type).toBe("text");
      expect(input.getAttribute("inputmode")).toBe("decimal");
      assertZeroOverflow(haCard);

      const confirmBtn = requireEl<HTMLButtonElement>(root, '[data-confirm-yes="finish_curing"]');

      // German decimal comma "120,5" is valid and keeps Confirm enabled
      input.value = "120,5";
      input.dispatchEvent(new Event("input"));
      await nextFrame(card);
      expect(root.querySelector("#run-dry-yield-err")).toBeNull();
      expect(input.getAttribute("aria-invalid")).toBe("false");
      expect(confirmBtn.disabled).toBe(false);
      assertZeroOverflow(haCard);

      // Invalid non-numeric text "abc" shows #run-dry-yield-err and disables Confirm
      input.value = "abc";
      input.dispatchEvent(new Event("input"));
      await nextFrame(card);
      expect(root.querySelector("#run-dry-yield-err")).not.toBeNull();
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(input.getAttribute("aria-describedby")).toBe("run-dry-yield-err");
      expect(confirmBtn.disabled).toBe(true);
      assertZeroOverflow(haCard);

      // Restore valid German decimal comma and confirm submits parsed numeric grams (120.5)
      input.value = "120,5";
      input.dispatchEvent(new Event("input"));
      await nextFrame(card);
      expect(confirmBtn.disabled).toBe(false);
      confirmBtn.click();
      await nextFrame(card);
      expect(serviceCalls).toContainEqual(
        expect.objectContaining({
          domain: "kraut_control",
          service: "finish_run",
          serviceData: { next_phase: "curing", dry_yield_grams: 120.5 },
        }),
      );
    } finally {
      cleanup();
    }
  });

  it("supports LTR and RTL horizontal tablist keyboard navigation, RTL layout, and phase-plan Escape focus restoration", async () => {
    const payload = makeRunPayload({
      entry_id: "e_run_tabs",
      growbox: "Tabbed Tent",
      run_id: "run-tabs-1",
      run_name: "Tabbed Photoperiod Run",
      phase: "vegetative",
      phase_label: "Vegetative",
      energy: makeRunEnergy({
        assumed_remaining_days: 14,
        run_energy_entity_id: "sensor.tab_run_e",
        run_cost_entity_id: "sensor.tab_run_c",
      }),
      carbon_filter: makeRunCarbonFilter({ entity_id: "sensor.tab_akf" }),
      phase_plan: {
        total_planned_days: 90,
        is_custom: false,
        active_phase_due: false,
        active_planned_days: 28,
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
            phase: "vegetative",
            label: "Vegetative",
            planned_days: 28,
            actual_days: 10,
            status: "active",
            is_custom: false,
            due: false,
          },
          {
            phase: "early_flower",
            label: "Early Flower",
            planned_days: 48,
            actual_days: null,
            status: "upcoming",
            is_custom: false,
            due: false,
          },
        ],
      },
      entities: {
        status: "sensor.tab_tent_status",
        growth_phase: "select.tab_tent_phase",
      },
    });

    const card = new KrautControlRunCard();
    card.setConfig({ growbox: "Tabbed Tent", language: "en", show_header: true });
    const { wrapper, cleanup } = mountInWrapper(412, card);

    try {
      card.hass = createMockHass({ payload }).hass;
      const overviewTab = await waitForShadow<HTMLButtonElement>(card, '[data-run-tab="overview"]');
      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      const planTab = requireEl<HTMLButtonElement>(root, '[data-run-tab="plan"]');
      const energyTab = requireEl<HTMLButtonElement>(root, '[data-run-tab="energy"]');

      // LTR horizontal roving tabindex: ArrowRight advances overview -> plan -> energy; Home returns
      overviewTab.focus();
      overviewTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await nextFrame(card);
      expect(planTab.getAttribute("aria-selected")).toBe("true");
      expect(planTab.getAttribute("tabindex")).toBe("0");
      expect(overviewTab.getAttribute("tabindex")).toBe("-1");
      expect(root.activeElement).toBe(planTab);

      // Phase-plan inline editor closes on Escape and restores focus to its toggle button
      const planToggle = requireEl<HTMLButtonElement>(root, '[data-phase-plan-toggle="true"]');
      planToggle.click();
      await nextFrame(card);
      expect(root.querySelector('[data-phase-plan-editor="true"]')).not.toBeNull();
      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(root.querySelector('[data-phase-plan-editor="true"]')).toBeNull();
      expect(root.activeElement).toBe(planToggle);

      planTab.focus();
      planTab.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
      await nextFrame(card);
      expect(energyTab.getAttribute("aria-selected")).toBe("true");
      expect(root.activeElement).toBe(energyTab);

      energyTab.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
      await nextFrame(card);
      expect(overviewTab.getAttribute("aria-selected")).toBe("true");
      expect(root.activeElement).toBe(overviewTab);

      // RTL layout & mirrored horizontal keyboard navigation (ArrowLeft moves forward)
      wrapper.dir = "rtl";
      wrapper.style.width = "360px";
      await nextFrame(card);
      expect(getComputedStyle(haCard).direction).toBe("rtl");
      assertZeroOverflow(haCard);
      expect(overviewTab.getBoundingClientRect().left).toBeGreaterThan(
        planTab.getBoundingClientRect().left,
      );

      overviewTab.focus();
      overviewTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      await nextFrame(card);
      expect(planTab.getAttribute("aria-selected")).toBe("true");
      expect(root.activeElement).toBe(planTab);
      assertZeroOverflow(haCard);

      planTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await nextFrame(card);
      expect(overviewTab.getAttribute("aria-selected")).toBe("true");
      expect(root.activeElement).toBe(overviewTab);
    } finally {
      cleanup();
    }
  });

  it("renders compact run count badges, actual completed phase days, and symmetrically centered energy headings at 360px", async () => {
    const payload = makeRunPayload({
      entry_id: "e_m3_run",
      growbox: "Material Tent",
      run_id: "run-m3",
      run_name: "Northern Lights #5",
      phase: "early_flower",
      phase_label: "Early Flower",
      phase_day: 9,
      run_day: 34,
      journal_entry_count: 14,
      journal_photo_count: 6,
      energy: makeRunEnergy({
        live_power_w: null,
        live_power_unavailable: false,
      }),
      phase_plan: {
        total_planned_days: 86,
        is_custom: false,
        active_phase_due: false,
        active_planned_days: 28,
        items: [
          {
            phase: "seedling",
            label: "Seedling",
            planned_days: 14,
            actual_days: 11,
            is_actual: true,
            status: "completed",
            is_custom: false,
            due: false,
          },
          {
            phase: "early_veg",
            label: "Early Veg",
            planned_days: 14,
            actual_days: null,
            is_actual: false,
            status: "completed",
            is_custom: false,
            due: false,
          },
          {
            phase: "early_flower",
            label: "Early Flower",
            planned_days: 28,
            actual_days: 9,
            status: "active",
            is_custom: false,
            due: false,
          },
        ],
      },
    });

    // 1) Compact run card renders prominent grow name and tonal entry/photo count badges
    const compactCard = new KrautControlRunCard();
    compactCard.setConfig({ growbox: "Material Tent", compact: true, language: "en" });
    const mountedCompact = mountInWrapper(360, compactCard);
    try {
      compactCard.hass = createMockHass({ payload }).hass;
      await waitForShadow(compactCard, '[data-compact-journal-counts="true"]');
      await nextFrame(compactCard);
      const compactRoot = requireShadowRoot(compactCard);
      const compactHaCard = requireEl<HTMLElement>(compactRoot, "ha-card");
      const nameEl = requireEl<HTMLElement>(compactRoot, ".run-name");
      expect(Number.parseFloat(getComputedStyle(nameEl).fontSize)).toBeGreaterThanOrEqual(15.5);
      expect(compactRoot.querySelectorAll(".run-compact-count-badge")).toHaveLength(2);
      expect(compactRoot.querySelector('[data-teaser-actual="true"]')?.textContent).toContain(
        "11 d",
      );
      assertZeroOverflow(compactHaCard);
    } finally {
      mountedCompact.cleanup();
    }

    // 2) Full run card centers Energy teaser/section headings symmetrically and shows confirmed actual days
    const fullCard = new KrautControlRunCard();
    fullCard.setConfig({ growbox: "Material Tent", show_header: true, language: "en" });
    const mountedFull = mountInWrapper(360, fullCard);
    try {
      fullCard.hass = createMockHass({ payload }).hass;
      const energyTeaser = await waitForShadow<HTMLButtonElement>(
        fullCard,
        '[data-overview-teaser="energy"]',
      );
      await nextFrame(fullCard);
      const fullRoot = requireShadowRoot(fullCard);
      const fullHaCard = requireEl<HTMLElement>(fullRoot, "ha-card");
      expect(fullRoot.querySelector("h2.kc-card-title")).not.toBeNull();
      expect(fullRoot.querySelector(".kc-icon-badge")).not.toBeNull();

      const teaserStyle = getComputedStyle(energyTeaser);
      expect(teaserStyle.paddingTop).toBe(teaserStyle.paddingBottom);
      assertZeroOverflow(fullHaCard);

      // Plan tab confirms actual duration with checkmark and omits checkmark on unconfirmed default
      requireEl<HTMLButtonElement>(fullRoot, '[data-run-tab="plan"]').click();
      await waitForShadow(fullCard, '[data-phase-plan-block="true"]');
      await nextFrame(fullCard);
      const actualRow = requireEl<HTMLElement>(fullRoot, '[data-plan-phase="seedling"]');
      expect(actualRow.getAttribute("data-plan-actual")).toBe("true");
      expect(actualRow.querySelector(".run-plan-step-days")?.textContent?.trim()).toBe("11 d");
      expect(actualRow.querySelector(".run-plan-done-icon")).not.toBeNull();

      const unconfirmedRow = requireEl<HTMLElement>(fullRoot, '[data-plan-phase="early_veg"]');
      expect(unconfirmedRow.hasAttribute("data-plan-actual")).toBe(false);
      expect(unconfirmedRow.querySelector(".run-plan-done-icon")).toBeNull();

      // Energy tab heading stays vertically centered even without a live-power pill
      requireEl<HTMLButtonElement>(fullRoot, '[data-run-tab="energy"]').click();
      const energyBlock = await waitForShadow<HTMLElement>(fullCard, '[data-energy-block="true"]');
      await nextFrame(fullCard);
      const secHead = requireEl<HTMLElement>(energyBlock, ".run-sec-head");
      const secTitle = requireEl<HTMLElement>(secHead, ".run-sec-title");
      const headRect = secHead.getBoundingClientRect();
      const titleRect = secTitle.getBoundingClientRect();
      expect(
        Math.abs((titleRect.top + titleRect.bottom) / 2 - (headRect.top + headRect.bottom) / 2),
      ).toBeLessThanOrEqual(2);
      assertZeroOverflow(fullHaCard);
    } finally {
      mountedFull.cleanup();
    }
  });
});

describe("kraut-control-settings-card browser layout & keyboard accessibility", () => {
  function buildBrowserSettingsHass() {
    const payload = makeSettingsCatalogPayload({
      global_group: makeSettingsGroup({
        key: "global",
        title: "All Growboxes (Global)",
        icon: "mdi:earth",
        rows: [
          makeSettingsRow({
            id: "global:register_sidebar_dashboard",
            key: "register_sidebar_dashboard",
            group: "global",
            label: "Sidebar dashboard",
            description: "Automatically register the KrautControl Lovelace dashboard.",
            menu_path: "Integration → Configure → Climate, Light & Dashboard",
            default_display: "On",
            keywords: "sidebar dashboard",
          }),
        ],
      }),
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "e_browser_settings",
          name: "Browser Tent",
          status_entity_id: undefined,
          modified_count: 1,
          groups: [
            makeSettingsGroup({
              modified_count: 1,
              rows: [
                makeSettingsRow({
                  id: "e_browser_settings:min_exhaust_speed",
                  key: "min_exhaust_speed",
                  label: "Minimum exhaust speed",
                  description: "Lower odor-control exhaust floor.",
                  source: "live_control",
                  source_label: "Live control",
                  menu_path: "Live Config Entity (inline editable)",
                  value_display: "25%",
                  default_display: "25%",
                  unit: "%",
                  keywords: "exhaust min abluft",
                  entity_control: {
                    entity_id: "number.browser_min_exhaust",
                    domain: "number",
                    min: 0,
                    max: 100,
                    step: 5,
                    unit: "%",
                    disabled_in_registry: false,
                  },
                }),
                makeSettingsRow({
                  id: "e_browser_settings:max_exhaust_speed",
                  key: "max_exhaust_speed",
                  label: "Maximum exhaust speed",
                  description: "Upper exhaust noise cap.",
                  source: "live_control",
                  source_label: "Live control",
                  menu_path: "Live Config Entity (inline editable)",
                  value_display: "80%",
                  default_display: "100%",
                  unit: "%",
                  is_modified: true,
                  is_active_limit: true,
                  effective_hint: "Currently capping actuator at 80% (unconstrained target 100%).",
                  effective_tone: "warn",
                  keywords: "exhaust max abluft",
                  entity_control: {
                    entity_id: "number.browser_max_exhaust",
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
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "e_browser_settings:light_intensity_mode",
                  key: "light_intensity_mode",
                  group: "light_photoperiod",
                  label: "Light intensity mode",
                  description: "Choose fixed max %, phase preset, or PPFD target loop.",
                  source: "live_control",
                  source_label: "Live control",
                  menu_path: "Live Config Entity (inline editable)",
                  value_display: "Manual max %",
                  default_display: "Manual max %",
                  keywords: "light mode ppfd",
                  entity_control: {
                    entity_id: "select.browser_light_mode",
                    domain: "select",
                    options: [
                      { value: "manual_percent", label: "Manual max %" },
                      { value: "phase_preset", label: "Phase preset %" },
                    ],
                    disabled_in_registry: false,
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "quiet_hours",
              title: "Quiet Hours",
              icon: "mdi:weather-night",
              rows: [
                makeSettingsRow({
                  id: "e_browser_settings:quiet_hours_enabled",
                  key: "quiet_hours_enabled",
                  group: "quiet_hours",
                  label: "Quiet-hours schedule",
                  description: "Arms quiet hours fan cap.",
                  source: "live_control",
                  source_label: "Live control",
                  menu_path: "Live Config Entity (inline editable)",
                  default_display: "Off",
                  keywords: "quiet hours",
                  entity_control: {
                    entity_id: "switch.browser_quiet",
                    domain: "switch",
                    disabled_in_registry: false,
                    default_value: false,
                  },
                }),
                makeSettingsRow({
                  id: "e_browser_settings:quiet_hours_start",
                  key: "quiet_hours_start",
                  group: "quiet_hours",
                  label: "Quiet-hours start",
                  description: "Start of quiet hours.",
                  value_display: "21:30",
                  default_display: "22:00",
                  is_modified: true,
                  keywords: "quiet start",
                  entry_id: "e_browser_settings",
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
                  id: "e_browser_settings:fusion_strategy",
                  key: "fusion_strategy",
                  group: "quiet_hours",
                  label: "Sensor fusion strategy",
                  description: "Mid-run risky option.",
                  value_display: "Average",
                  default_display: "Average",
                  is_expert: true,
                  keywords: "fusion",
                  entry_id: "e_browser_settings",
                  can_reset: false,
                  option_control: {
                    value_type: "select",
                    raw_value: "average",
                    default_value: "average",
                    options: [
                      { value: "average", label: "Average" },
                      { value: "worst_case", label: "Worst-case conservative" },
                    ],
                    mid_run_risky: true,
                    scope: "growbox",
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "curing",
              title: "Curing Containers",
              icon: "mdi:jar-outline",
              configured: false,
              add_hint: "No curing containers configured.",
              rows: [],
            }),
          ],
        }),
      ],
      server_now_utc: undefined,
    });

    return createMockHass({
      user: { is_admin: true },
      states: {
        "number.browser_min_exhaust": { state: "25" },
        "number.browser_max_exhaust": { state: "80" },
        "select.browser_light_mode": { state: "manual_percent" },
        "switch.browser_quiet": { state: "on" },
      },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/export_settings") {
          return {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: "Browser Tent",
            entry_id: "e_browser_settings",
            diff_count: 1,
            diff: { quiet_hours_start: "21:30" },
            all_settings: { quiet_hours_start: "21:30" },
          };
        }
        if (msg.type === "kraut_control/import_settings") {
          return {
            ok: true,
            dry_run: true,
            entry_id: "e_browser_settings",
            applied_count: 0,
            skipped_keys: [],
            invalid_keys: {},
            changes: [
              {
                key: "fusion_strategy",
                label: "Sensor fusion strategy",
                current_display: "Average",
                next_display: "Worst-case conservative",
                mid_run_risky: true,
                requires_reload: false,
              },
            ],
            requires_reload: false,
            has_mid_run_risky: true,
          };
        }
        return payload;
      },
    }).hass;
  }

  it("keeps 360px/412px mobile layout, active-limits jump, and paired steppers zero-overflow with clear hitboxes", async () => {
    const card = new KrautControlSettingsCard();
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(360, card);
    try {
      card.hass = buildBrowserSettingsHass();
      await waitForShadow<HTMLElement>(card, '[data-row-key="light_intensity_mode"]');
      await nextFrame(card);

      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);
      expect(root.querySelector("[data-active-limits-banner]")).not.toBeNull();
      expect(requireEl<HTMLElement>(root, "[data-match-count]").getAttribute("role")).toBe(
        "status",
      );
      for (const sel of [
        "[data-scope-select]",
        "[data-mobile-category-select]",
        "[data-expert-toggle]",
        '[data-jump-limit="max_exhaust_speed"]',
        "[data-overflow-menu-toggle]",
      ]) {
        const rect = requireEl<HTMLElement>(root, sel).getBoundingClientRect();
        expect(rect.height).toBeGreaterThanOrEqual(24);
      }

      // Compact 360px mobile header hides desktop secondary pills into the ⋯ overflow menu
      expect(
        getComputedStyle(requireEl<HTMLElement>(root, ".sh-header-secondary-actions")).display,
      ).toBe("none");
      expect(
        getComputedStyle(requireEl<HTMLElement>(root, ".sh-overflow-anchor")).display,
      ).not.toBe("none");
      const firstRowOffset =
        requireEl<HTMLElement>(
          root,
          '[data-row-key="light_intensity_mode"]',
        ).getBoundingClientRect().top - haCard.getBoundingClientRect().top;
      expect(firstRowOffset).toBeLessThan(360);

      // Select dropdown + trailing [↗] more-info stay strictly side-by-side on the same row at 360px & 320px
      for (const width of [360, 320]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        const lightSelectRect = requireEl<HTMLSelectElement>(
          root,
          '[data-inline-select="select.browser_light_mode"]',
        ).getBoundingClientRect();
        const moreInfoRect = requireEl<HTMLButtonElement>(
          root,
          '[data-more-info="select.browser_light_mode"]',
        ).getBoundingClientRect();
        expect(Math.abs(lightSelectRect.top - moreInfoRect.top)).toBeLessThanOrEqual(4);
        expect(moreInfoRect.left).toBeGreaterThanOrEqual(lightSelectRect.right - 1);
        expect(lightSelectRect.width).toBeGreaterThanOrEqual(150);
      }
      wrapper.style.width = "360px";
      await nextFrame(card);

      // Search clear button restores focus to the search input
      const searchInput = requireEl<HTMLInputElement>(root, "[data-settings-search]");
      searchInput.value = "exhaust";
      searchInput.dispatchEvent(new Event("input"));
      await nextFrame(card);
      const clearBtn = requireEl<HTMLButtonElement>(root, "[data-search-clear]");
      clearBtn.click();
      await nextFrame(card);
      expect(searchInput.value).toBe("");
      expect(root.activeElement).toBe(searchInput);

      requireEl<HTMLButtonElement>(root, '[data-jump-limit="max_exhaust_speed"]').click();
      await waitForShadow<HTMLElement>(card, '[data-pair-id="exhaust_speed"]');
      await nextFrame(card);

      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipClearance(`settings paired steppers @ ${width}px`, root, 1);
        const row = requireEl<HTMLElement>(root, '[data-row-key="max_exhaust_speed"]');
        const tipHalo = tipHitbox(requireEl<HTMLElement>(row, "kc-tooltip"));
        const decRect = requireEl<HTMLElement>(
          row,
          '[data-step-dec="number.browser_max_exhaust"]',
        ).getBoundingClientRect();
        expect(rectsOverlap(tipHalo, decRect)).toBe(false);
      }
    } finally {
      cleanup();
    }
  });

  it("handles mobile category switch, mid-run confirm bar, accessible portability drawer, and desktop rail keyboard nav", async () => {
    const card = new KrautControlSettingsCard();
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(360, card);
    try {
      card.hass = buildBrowserSettingsHass();
      await waitForShadow<HTMLElement>(card, '[data-row-key="light_intensity_mode"]');
      await nextFrame(card);
      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");

      const mobileSel = requireEl<HTMLSelectElement>(root, "[data-mobile-category-select]");
      mobileSel.value = "group:quiet_hours";
      mobileSel.dispatchEvent(new Event("change"));
      await waitForShadow<HTMLElement>(card, '[data-inline-switch="switch.browser_quiet"]');
      requireEl<HTMLButtonElement>(root, "[data-expert-toggle]").click();
      await waitForShadow<HTMLSelectElement>(card, '[data-option-select="fusion_strategy"]');
      await nextFrame(card);

      for (const sel of [
        '[data-inline-switch="switch.browser_quiet"]',
        '[data-more-info="switch.browser_quiet"]',
      ]) {
        expect(
          requireEl<HTMLElement>(root, sel).getBoundingClientRect().height,
        ).toBeGreaterThanOrEqual(24);
      }

      // Mid-run risky option opens alertdialog confirm bar, focuses Cancel, and restores focus on Escape
      const fusionSel = requireEl<HTMLSelectElement>(
        root,
        '[data-option-select="fusion_strategy"]',
      );
      fusionSel.value = "worst_case";
      fusionSel.dispatchEvent(new Event("change"));
      const fusionConfirm = await waitForShadow<HTMLElement>(
        card,
        '[data-confirm-bar="fusion_strategy"]',
      );
      await nextFrame(card);
      expect(fusionConfirm.getAttribute("role")).toBe("alertdialog");
      expect(root.activeElement?.hasAttribute("data-confirm-cancel")).toBe(true);
      assertZeroOverflow(haCard);

      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(root.querySelector('[data-confirm-bar="fusion_strategy"]')).toBeNull();
      expect(root.activeElement).toBe(fusionSel);

      // At 360px mobile, Export / Import lives inside the accessible ⋯ overflow menu
      const overflowBtn = requireEl<HTMLButtonElement>(root, "[data-overflow-menu-toggle]");
      expect(overflowBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(36);
      overflowBtn.click();
      const overflowMenu = await waitForShadow<HTMLElement>(card, '[role="menu"]');
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const exportMenuItem = [
        ...overflowMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ].find((el) => el.textContent?.includes("Export / Import"));
      expect(exportMenuItem).toBeDefined();
      exportMenuItem?.click();
      await waitForShadow<HTMLElement>(card, '[data-portability-drawer="e_browser_settings"]');
      await nextFrame(card);
      assertZeroOverflow(haCard);

      // File input inside Export/Import drawer is keyboard-focusable (not display: none)
      const fileInput = requireEl<HTMLInputElement>(root, "[data-import-file]");
      expect(getComputedStyle(fileInput).display).not.toBe("none");
      fileInput.focus();
      expect(root.activeElement).toBe(fileInput);

      // Risky import confirm bar uses role="alertdialog", focuses Cancel on open, and restores focus on Escape
      const ta = requireEl<HTMLTextAreaElement>(root, "[data-import-textarea]");
      ta.value = JSON.stringify({ fusion_strategy: "worst_case" });
      ta.dispatchEvent(new Event("input"));
      await nextFrame(card);
      requireEl<HTMLButtonElement>(root, "[data-import-preview-btn]").click();
      const applyBtn = await waitForShadow<HTMLButtonElement>(card, "[data-import-apply-btn]");
      applyBtn.click();
      const importBar = await waitForShadow<HTMLElement>(card, "[data-import-confirm-bar]");
      await nextFrame(card);
      expect(importBar.getAttribute("role")).toBe("alertdialog");
      expect(root.activeElement?.hasAttribute("data-import-confirm-cancel")).toBe(true);
      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(root.querySelector("[data-import-confirm-bar]")).toBeNull();
      expect(root.activeElement?.hasAttribute("data-import-apply-btn")).toBe(true);

      // Desktop 740/840/1280px: Master-Detail rail visible, vertical tablist keyboard nav works
      for (const width of [740, 840, 1280]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
      }

      const rail = requireEl<HTMLElement>(root, ".sh-rail");
      expect(getComputedStyle(rail).display).not.toBe("none");
      const tablist = requireEl<HTMLElement>(root, '[role="tablist"]');
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
      await nextFrame(card);
      expect(root.activeElement?.getAttribute("data-nav-tab")).toBe("limits");
      expect(
        requireEl<HTMLElement>(root, '[role="tabpanel"]').getAttribute("aria-labelledby"),
      ).toBe("sh-nav-tab-limits");
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await nextFrame(card);
      expect(root.activeElement?.getAttribute("data-nav-tab")).toBe("changed");
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });

  it("verifies Settings Hub harmonized radii, streamlined context bar, and gradual lights-on shift across 360px/412px/1280px", async () => {
    const payload = makeSettingsCatalogPayload({
      global_group: makeSettingsGroup({
        key: "global",
        title: "All Growboxes (Global)",
        icon: "mdi:earth",
        rows: [
          makeSettingsRow({
            id: "global:register_sidebar_dashboard",
            key: "register_sidebar_dashboard",
            group: "global",
            label: "Sidebar dashboard",
            description: "Automatically register the KrautControl Lovelace dashboard.",
          }),
        ],
      }),
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "e_shift_browser",
          name: "Shift Tent",
          status_entity_id: "sensor.shift_tent_status",
          view_path: "/kraut-control/shift-tent",
          active_lights_on_shift: {
            start_time: "06:00",
            current_time: "07:00",
            target_time: "09:00",
            max_minutes_per_day: 30,
            direction: "later",
            completed_steps: 2,
            total_steps: 6,
          },
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "e_shift_browser:lights_on_time",
                  key: "lights_on_time",
                  group: "light_photoperiod",
                  label: "Lights-on time",
                  description: "Daily photoperiod start.",
                  value_display: "07:00",
                  default_display: "06:00",
                  entry_id: "e_shift_browser",
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const { hass, serviceCalls } = createMockHass({
      user: { is_admin: true },
      payload,
    });
    const card = new KrautControlSettingsCard();
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(1280, card);
    try {
      card.hass = hass;
      await waitForShadow<HTMLElement>(card, '[data-settings-active-shift="true"]');
      await nextFrame(card);

      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");

      // Harmonized radii: pill header action & scope selector (>= 99px), 12px M3 search/category inputs
      const exportBtnRadius = Number.parseFloat(
        getComputedStyle(requireEl<HTMLElement>(root, "[data-portability-toggle]")).borderRadius,
      );
      expect(exportBtnRadius).toBeGreaterThanOrEqual(99);
      const scopeRadius = Number.parseFloat(
        getComputedStyle(requireEl<HTMLElement>(root, "[data-scope-select]")).borderRadius,
      );
      expect(scopeRadius).toBeGreaterThanOrEqual(99);
      const searchRadius = Number.parseFloat(
        getComputedStyle(requireEl<HTMLElement>(root, "[data-settings-search]")).borderRadius,
      );
      expect(searchRadius).toBeCloseTo(12, 0);
      const mobileCatRadius = Number.parseFloat(
        getComputedStyle(requireEl<HTMLElement>(root, "[data-mobile-category-select]"))
          .borderRadius,
      );
      expect(mobileCatRadius).toBeCloseTo(12, 0);

      // Streamlined context bar omits duplicate growbox heading when scope dropdown is shown
      const contextBar = requireEl<HTMLElement>(root, '[data-settings-context-bar="true"]');
      expect(contextBar.querySelector(".sh-context-scope")).toBeNull();
      const openTentBtn = requireEl<HTMLButtonElement>(
        contextBar,
        '[data-open-operational="growbox"]',
      );
      expect(openTentBtn.textContent).toContain("Open Shift Tent");

      // Expand gradual shift form -> verify Escape restores focus -> re-open and confirm shift
      const shiftToggle = requireEl<HTMLButtonElement>(root, '[data-settings-shift-toggle="true"]');
      shiftToggle.click();
      await waitForShadow<HTMLElement>(card, '[data-settings-shift-panel="true"]');
      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();
      expect(root.activeElement).toBe(shiftToggle);

      shiftToggle.click();
      await waitForShadow<HTMLElement>(card, '[data-settings-shift-panel="true"]');
      const timeInput = requireEl<HTMLInputElement>(root, '[data-shift-target-time="true"]');
      timeInput.value = "10:00";
      timeInput.dispatchEvent(new Event("input"));
      const stepInput = requireEl<HTMLInputElement>(root, '[data-shift-step-minutes="true"]');
      stepInput.value = "25";
      stepInput.dispatchEvent(new Event("input"));
      await nextFrame(card);
      requireEl<HTMLButtonElement>(root, '[data-shift-schedule-btn="true"]').click();
      await waitForShadow<HTMLElement>(card, '[data-shift-confirm-bar="true"]');

      for (const width of [360, 412, 1280]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
      }

      requireEl<HTMLButtonElement>(root, '[data-shift-confirm-yes="true"]').click();
      await nextFrame(card);
      expect(serviceCalls).toContainEqual(
        expect.objectContaining({
          domain: "kraut_control",
          service: "shift_lights_on_time",
          serviceData: { target_time: "10:00", max_minutes_per_day: 25, cancel: false },
          target: { entity_id: "sensor.shift_tent_status" },
        }),
      );

      // Cancel active shift requires inline confirmation bar ([data-shift-cancel-confirm-bar="true"])
      const callsBeforeCancel = serviceCalls.length;
      const cancelShiftBtn = requireEl<HTMLButtonElement>(
        root,
        '[data-settings-cancel-shift="true"]',
      );
      cancelShiftBtn.click();
      const cancelConfirmBar = await waitForShadow<HTMLElement>(
        card,
        '[data-shift-cancel-confirm-bar="true"]',
      );
      expect(cancelConfirmBar.getAttribute("role")).toBe("alertdialog");
      expect(serviceCalls.length).toBe(callsBeforeCancel);
      for (const width of [360, 412, 1280]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
      }
      requireEl<HTMLButtonElement>(root, '[data-shift-cancel-confirm-yes="true"]').click();
      await nextFrame(card);
      expect(serviceCalls).toContainEqual(
        expect.objectContaining({
          domain: "kraut_control",
          service: "shift_lights_on_time",
          serviceData: { cancel: true },
          target: { entity_id: "sensor.shift_tent_status" },
        }),
      );
    } finally {
      cleanup();
    }
  });

  it("mirrors RTL Master-Detail layout and switch thumbs with zero overflow and keyboard navigation across 360px and 840px", async () => {
    const card = new KrautControlSettingsCard();
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(840, card);
    wrapper.dir = "rtl";

    try {
      card.hass = buildBrowserSettingsHass();
      await waitForShadow<HTMLElement>(card, '[data-row-key="light_intensity_mode"]');
      await nextFrame(card);

      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      expect(getComputedStyle(haCard).direction).toBe("rtl");
      assertZeroOverflow(haCard);

      // Desktop 840px RTL: Master-Detail rail sits on inline-start (right) of detail pane
      const rail = requireEl<HTMLElement>(root, ".sh-rail");
      const detail = requireEl<HTMLElement>(root, '[role="tabpanel"]');
      expect(getComputedStyle(rail).display).not.toBe("none");
      expect(rail.getBoundingClientRect().left).toBeGreaterThan(
        detail.getBoundingClientRect().left,
      );

      // Vertical tablist End / ArrowUp navigation works in RTL
      const tablist = requireEl<HTMLElement>(root, '[role="tablist"]');
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
      await nextFrame(card);
      const lastTabKey = requireAttr(
        requireEl<HTMLElement>(root, '[role="tab"][aria-selected="true"]'),
        "data-nav-tab",
      );
      expect(root.activeElement?.getAttribute("data-nav-tab")).toBe(lastTabKey);

      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      await nextFrame(card);
      expect(root.activeElement?.getAttribute("data-nav-tab")).not.toBe(lastTabKey);

      // Mobile 360px RTL: rail hides, ON switch thumb translates negatively (-20px), zero overflow
      wrapper.style.width = "360px";
      await nextFrame(card);
      expect(getComputedStyle(rail).display).toBe("none");
      assertZeroOverflow(haCard);

      const mobileSel = requireEl<HTMLSelectElement>(root, "[data-mobile-category-select]");
      mobileSel.value = "group:quiet_hours";
      mobileSel.dispatchEvent(new Event("change"));
      const quietSwitch = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-inline-switch="switch.browser_quiet"]',
      );
      await nextFrame(card);
      const thumb = requireEl<HTMLElement>(quietSwitch, ".sh-switch-thumb");
      const thumbMatrix = new DOMMatrixReadOnly(getComputedStyle(thumb).transform);
      expect(thumbMatrix.m41).toBeLessThan(0);
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });

  it("prevents long linked-entity lists from squeezing labels, offsets sticky rail by --header-height, and renders inline genetics + read-only hardware wiring at 1280px/360px/320px", async () => {
    const payload = makeSettingsCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "e_wiring_browser",
          name: "Wiring Tent",
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "e_wiring_browser:genetics_type",
                  key: "genetics_type",
                  group: "light_photoperiod",
                  label: "Genetics",
                  description: "Select photoperiod or autoflower light profile.",
                  source: "options",
                  source_label: "Options",
                  value_display: "Photoperiod (18/6 → 12/12)",
                  default_display: "Photoperiod (18/6 → 12/12)",
                  requires_reload: false,
                  entry_id: "e_wiring_browser",
                  option_control: {
                    value_type: "select",
                    raw_value: "photoperiod",
                    default_value: "photoperiod",
                    options: [
                      { value: "photoperiod", label: "Photoperiod (18/6 → 12/12)" },
                      { value: "autoflower", label: "Autoflower" },
                    ],
                    mid_run_risky: true,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "e_wiring_browser:circulation_fans",
                  key: "circulation_fans",
                  group: "light_photoperiod",
                  label: "Circulation fans",
                  description: "Multi-entity linked fan devices bound to this growbox.",
                  source: "reconfigure",
                  source_label: "Reconfigure",
                  value_display:
                    "fan.growbox_circulation_upper_left_primary, fan.growbox_circulation_upper_right_primary, fan.growbox_circulation_lower_left_aux, fan.growbox_circulation_lower_right_aux, switch.growbox_circulation_oscillation_plug, sensor.growbox_circulation_power_meter",
                  requires_reload: true,
                  deep_link: "/config/integrations/integration/kraut_control",
                }),
              ],
            }),
          ],
          hardware_wiring: {
            bindings: [
              {
                role: "exhaust_fan",
                role_label: "Exhaust fan",
                actuator_id: "exhaust_fan:fan.wiring_exhaust",
                control_entity_id: "fan.wiring_exhaust",
                control_name: "AC Infinity T6",
                mode_select_entity_id: "select.wiring_exhaust_mode",
                power_switch_entity_id: "switch.wiring_exhaust_plug",
                power_sensor_entity_id: "sensor.wiring_exhaust_power",
                power_sensor_shared: true,
              },
            ],
            sensors: [
              {
                entity_id: "sensor.wiring_canopy_temp",
                name: "Canopy Temp",
                metric: "temperature",
                placement: "canopy",
                placement_label: "Canopy",
              },
              {
                entity_id: "sensor.wiring_lower_rh",
                name: "Lower Humidity",
                metric: "humidity",
                placement: "lower",
                placement_label: "Lower",
              },
            ],
            subentries: [
              {
                subentry_id: "sub_irr_w1",
                subentry_type: "irrigation_zone",
                subentry_type_label: "Irrigation zones",
                title: "Coco Zone 1",
                entity_ids: ["switch.wiring_pump", "sensor.wiring_vwc"],
              },
            ],
            ambiguous_group_count: 1,
            deep_link: "/config/integrations/integration/kraut_control",
          },
        }),
      ],
    });

    const card = new KrautControlSettingsCard();
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(1280, card);
    wrapper.style.setProperty("--header-height", "64px");
    try {
      card.hass = createMockHass({ user: { is_admin: true }, payload }).hass;
      await waitForShadow<HTMLElement>(card, '[data-row-key="circulation_fans"]');
      await nextFrame(card);

      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      // Isolated stacking context + sticky rail offset respects --header-height (64 + 12 = 76px)
      expect(getComputedStyle(haCard).isolation).toBe("isolate");
      const rail = requireEl<HTMLElement>(root, ".sh-rail");
      expect(getComputedStyle(rail).position).toBe("sticky");
      expect(getComputedStyle(rail).top).toBe("76px");

      // Long linked-entity list wraps cleanly as chips without squeezing label column at 1280px
      const hwRow = requireEl<HTMLElement>(root, '[data-row-key="circulation_fans"]');
      const infoRect = requireEl<HTMLElement>(hwRow, ".sh-row-info").getBoundingClientRect();
      const labelRect = requireEl<HTMLElement>(hwRow, ".sh-row-label").getBoundingClientRect();
      const chips = [...hwRow.querySelectorAll<HTMLElement>(".sh-entity-chip")];
      expect(chips).toHaveLength(6);
      expect(infoRect.width).toBeGreaterThanOrEqual(240);
      expect(labelRect.height).toBeLessThanOrEqual(40);

      // Inline genetics_type renders as editable select with zero reload metadata
      const genRow = requireEl<HTMLElement>(root, '[data-row-key="genetics_type"]');
      expect(genRow.querySelector('[data-option-select="genetics_type"]')).not.toBeNull();
      expect(genRow.querySelector("[data-meta-reload]")).toBeNull();
      expect(genRow.querySelector("[data-meta-mid-run] kc-tooltip")).not.toBeNull();
      assertTooltipClearance("settings metadata tooltips @ 1280px", root, 2);

      // Expand read-only Hardware Wiring Overview disclosure and verify layout across 1280px, 360px, and 320px
      const wiring = requireEl<HTMLDetailsElement>(root, '[data-hardware-wiring="true"]');
      expect(wiring.open).toBe(false);
      requireEl<HTMLElement>(wiring, "summary").click();
      await nextFrame(card);
      expect(wiring.open).toBe(true);
      expect(wiring.querySelector("[data-wiring-ambiguous-alert]")).not.toBeNull();
      expect(wiring.querySelector('[data-wiring-grouped="true"]')).not.toBeNull();
      expect(wiring.querySelector('[data-wiring-placement="canopy"]')).not.toBeNull();
      expect(wiring.querySelector("input, select, textarea, button")).toBeNull();

      for (const width of [1280, 360, 320]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
      }
    } finally {
      cleanup();
    }
  });

  it("renders Sensor Calibration section and inline Salt Test Assistant with zero overflow across 1280px, 360px, and 320px", async () => {
    const wsCalls: Record<string, unknown>[] = [];
    const payload = makeSettingsCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "e_cal_browser",
          name: "Calibration Tent",
          groups: [
            makeSettingsGroup({
              key: "sensors_placement",
              title: "Sensors & placement",
              icon: "mdi:thermometer-lines",
              rows: [
                makeSettingsRow({
                  id: "e_cal_browser:temp_sensor",
                  key: "temp_sensor",
                  group: "sensors_placement",
                  label: "Canopy temperature sensor",
                  value_display: "Canopy Temp",
                }),
              ],
            }),
          ],
          sensor_calibrations: [
            {
              entity_id: "sensor.cal_temp",
              name: "Canopy Temp",
              metric: "temp",
              scope: "tent",
              scope_label: "Tent",
              raw_value: 24.0,
              calibrated_value: 24.5,
              offset: 0.5,
              calibrated_at: "2026-04-10",
              calibration_due: false,
              age_days: 65,
              is_unavailable: false,
              is_stale: false,
              unit: "°C",
              min_offset: -5,
              max_offset: 5,
            },
            {
              entity_id: "sensor.cal_rh",
              name: "Canopy Humidity",
              metric: "rh",
              scope: "tent",
              scope_label: "Tent",
              raw_value: 78.8,
              calibrated_value: 76.8,
              offset: -2.0,
              calibrated_at: "2025-01-10",
              calibration_due: true,
              age_days: 400,
              is_unavailable: false,
              is_stale: false,
              unit: "%",
              min_offset: -15,
              max_offset: 15,
            },
          ],
        }),
      ],
    });

    const card = new KrautControlSettingsCard();
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(1280, card);
    try {
      card.hass = createMockHass({
        user: { is_admin: true },
        callWS: (msg) => {
          wsCalls.push(msg);
          if (msg.type === "kraut_control/set_sensor_calibration") {
            return {
              ok: true,
              entry_id: "e_cal_browser",
              entity_id: msg.entity_id,
              metric: "rh",
              offset: msg.offset,
              calibrated_at: "2026-06-15",
              synced_entries: 1,
            };
          }
          return payload;
        },
      }).hass;
      await waitForShadow<HTMLElement>(card, "[data-sensor-calibration-section]");
      await nextFrame(card);

      const root = requireShadowRoot(card);
      const haCard = requireEl<HTMLElement>(root, "ha-card");
      expect(root.querySelectorAll("[data-cal-entity]").length).toBe(2);
      expect(root.querySelector("[data-cal-due]")).not.toBeNull();

      // Open inline Salt Test Assistant
      requireEl<HTMLButtonElement>(root, "[data-open-salt-test]").click();
      await nextFrame(card);
      const assistant = requireEl<HTMLElement>(root, "kc-salt-test-assistant");
      const assistantRoot = requireShadowRoot(assistant);
      const sensorSel = requireEl<HTMLSelectElement>(assistantRoot, "[data-salt-sensor-select]");
      sensorSel.value = "sensor.cal_rh";
      sensorSel.dispatchEvent(new Event("change"));
      await nextFrame(card);

      // Verify raw value prefill (78.8) and zero overflow at 1280px, 360px, and 320px
      expect(requireEl<HTMLInputElement>(assistantRoot, "[data-salt-measured]").value).toBe("78.8");

      for (const width of [1280, 360, 320]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
      }

      // Click Apply offset via Salt Test Assistant
      requireEl<HTMLButtonElement>(assistantRoot, "[data-salt-apply-btn]").click();
      await nextFrame(card);
      expect(wsCalls).toContainEqual(
        expect.objectContaining({
          type: "kraut_control/set_sensor_calibration",
          entry_id: "e_cal_browser",
          entity_id: "sensor.cal_rh",
        }),
      );
    } finally {
      cleanup();
    }
  });
});
