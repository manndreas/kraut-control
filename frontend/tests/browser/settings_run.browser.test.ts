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
  assertZeroOverflow,
  mountInWrapper,
  nextFrame,
  rectsOverlap,
  setupBrowserSuite,
  tipHitbox,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

describe("kraut-control-irrigation-card browser layout", () => {
  it("renders VWC bullet gauge, drift chips, inline confirm bar, and zero overflow at 412px/360px", async () => {
    const payload = makeIrrigationPayload({
      language: "de",
      phase_label: "Späte Blüte / Reife",
      server_now_utc: new Date().toISOString(),
      zones: [
        makeIrrigationZone({
          zone_id: "z1",
          substrate_label: "Coco / Steinwolle",
          status_label: "Bereit",
          last_watered_iso: new Date(Date.now() - 45 * 60_000).toISOString(),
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

      const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
      assertZeroOverflow(haCard!);

      // Real VWC gauge button, track & needle geometry + touch target heights
      const gaugeBtn = card.shadowRoot?.querySelector<HTMLButtonElement>("button.irr-gauge");
      const track = card.shadowRoot?.querySelector<HTMLElement>(".irr-gauge-track");
      const needle = card.shadowRoot?.querySelector<HTMLElement>(".irr-gauge-needle");
      expect(gaugeBtn).not.toBeNull();
      expect(gaugeBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      expect(track!.getBoundingClientRect().width).toBeGreaterThan(200);
      expect(needle!.getBoundingClientRect().width).toBeGreaterThanOrEqual(10);
      expect(
        card.shadowRoot!.querySelector<HTMLElement>(".irr-vwc-btn")!.getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(28);
      expect(
        card.shadowRoot!.querySelector<HTMLElement>(".irr-budget-btn")!.getBoundingClientRect()
          .height,
      ).toBeGreaterThanOrEqual(28);
      expect(
        card.shadowRoot!.querySelector<HTMLElement>('[data-chip="ec"]')!.getBoundingClientRect()
          .height,
      ).toBeGreaterThanOrEqual(28);

      // Water now button meets >= 36px touch target, opens accessible inline confirm bar, and moves focus
      const waterBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="z1"]');
      expect(waterBtn).not.toBeNull();
      expect(waterBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(35);
      expect(waterBtn!.getAttribute("aria-expanded")).toBe("false");
      waterBtn!.click();
      await nextFrame(card);
      const confirmBar = card.shadowRoot?.querySelector<HTMLElement>('[data-confirm-water="z1"]');
      expect(confirmBar).not.toBeNull();
      expect(waterBtn!.getAttribute("aria-expanded")).toBe("true");
      const labelledBy = confirmBar!.getAttribute("aria-labelledby");
      expect(labelledBy).toBeTruthy();
      expect(card.shadowRoot?.getElementById(labelledBy!)?.textContent).toBeTruthy();
      expect(card.shadowRoot?.activeElement?.hasAttribute("data-confirm-cancel")).toBe(true);
      assertZeroOverflow(haCard!);

      // Escape closes inline confirm bar and restores focus to trigger button
      haCard!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(card.shadowRoot?.querySelector('[data-confirm-water="z1"]')).toBeNull();
      expect(card.shadowRoot?.activeElement).toBe(waterBtn);

      // Lockout banner (capitalized DE reason) & drift chip (inline safe range) render cleanly
      const lockoutBanner = card.shadowRoot?.querySelector('[data-lockout-banner="z2"]');
      expect(lockoutBanner).not.toBeNull();
      expect(lockoutBanner!.textContent).toContain("Kein Bodenfeuchte-Anstieg");
      const driftChip = card.shadowRoot?.querySelector('[data-chip="water_temp"].is-drift');
      expect(driftChip).not.toBeNull();
      expect(driftChip!.textContent).toContain("16,0–24,0");

      // 360px mobile baseline: zero horizontal overflow with open confirm bar
      wrapper.style.width = "360px";
      waterBtn!.click();
      await nextFrame(card);
      assertZeroOverflow(haCard!);

      // Push extreme 0% & 100% VWC needles + German active-pulsing header at 360px
      pushEvent({
        ...payload,
        server_now_utc: new Date().toISOString(),
        zones: [
          {
            ...payload.zones[0],
            status: "pulsing",
            status_label: "Gießimpuls aktiv",
            severity: "active",
            is_pulsing: true,
            pulse_ends_at_iso: new Date(Date.now() + 85_000).toISOString(),
            vwc_pct: 0,
            can_water_now: false,
            entities: { ...payload.zones[0].entities, actuator: "switch.coco_pump" },
          },
          { ...payload.zones[1], vwc_pct: 100 },
        ],
      });
      await nextFrame(card);
      assertZeroOverflow(haCard!);

      for (const zid of ["z1", "z2"]) {
        const zTrack = card.shadowRoot?.querySelector<HTMLElement>(
          `[data-vwc-zone="${zid}"] .irr-gauge-track`,
        );
        const zNeedle = card.shadowRoot?.querySelector<HTMLElement>(
          `[data-vwc-zone="${zid}"] .irr-gauge-needle`,
        );
        expect(zTrack).not.toBeNull();
        expect(zNeedle).not.toBeNull();
        const tRect = zTrack!.getBoundingClientRect();
        const nRect = zNeedle!.getBoundingClientRect();
        expect(nRect.left).toBeGreaterThanOrEqual(tRect.left - 1);
        expect(nRect.right).toBeLessThanOrEqual(tRect.right + 1);
      }

      // Verify zero hitbox overlap (including <kc-tooltip> 7px touch halo) at 360px & 412px
      pushEvent({
        ...payload,
        server_now_utc: new Date().toISOString(),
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
        assertZeroOverflow(haCard!);

        const vwcBtn = card
          .shadowRoot!.querySelector<HTMLElement>(".irr-vwc-btn")!
          .getBoundingClientRect();
        const vwcTip = tipHitbox(
          card.shadowRoot!.querySelector<HTMLElement>(".irr-vwc-target-wrap kc-tooltip")!,
        );
        const gBtn = card
          .shadowRoot!.querySelector<HTMLElement>("button.irr-gauge")!
          .getBoundingClientRect();
        const darkTip = tipHitbox(
          card.shadowRoot!.querySelector<HTMLElement>(".irr-state-line kc-tooltip")!,
        );
        const bBtn = card
          .shadowRoot!.querySelector<HTMLElement>(".irr-budget-btn")!
          .getBoundingClientRect();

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
    const payload = makeCuringPayload({
      language: "de",
      entry_id: "e_dry",
      growbox: "Trockenzelt 60/60",
      phase_label: "Trocknung (60/60)",
      status_entity_id: "sensor.trockenzelt_status",
      journal_path: undefined,
      drying: makeCuringDrying({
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
      }),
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

      const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
      assertZeroOverflow(haCard!);

      // Real bullet-gauge track, too-dry zone, burp tick, and needle geometry
      const track = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge .kc-gauge-track");
      const tooDryZone = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-too-dry");
      const burpTick = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-burp-tick");
      const needle = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-needle");
      expect(track!.getBoundingClientRect().width).toBeGreaterThan(200);
      expect(tooDryZone!.getBoundingClientRect().width).toBeGreaterThan(10);
      expect(burpTick!.getBoundingClientRect().height).toBeGreaterThanOrEqual(12);
      expect(needle!.getBoundingClientRect().width).toBeGreaterThanOrEqual(10);

      // Top-first burp alert banner, WCAG 2.5.8 touch targets, rest-visible drill icon, and zero hitbox overlaps
      expect(card.shadowRoot?.querySelector('[data-burp-banner="true"]')).not.toBeNull();
      const jar1Pill = card.shadowRoot?.querySelector<HTMLElement>(
        '[data-jar-status-pill="jar1"].is-warn',
      );
      expect(jar1Pill).not.toBeNull();
      expect(jar1Pill!.getAttribute("role")).toBeNull();
      expect(jar1Pill!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      const drillIcon = jar1Pill!.querySelector<HTMLElement>(".cur-drill-icon");
      expect(drillIcon).not.toBeNull();
      expect(Number.parseFloat(getComputedStyle(drillIcon!).opacity)).toBeGreaterThanOrEqual(0.7);
      expect(
        card
          .shadowRoot!.querySelector<HTMLElement>('[data-jar-temp="jar1"]')!
          .getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(24);
      expect(
        card
          .shadowRoot!.querySelector<HTMLButtonElement>('[data-jar-id="jar1"] button.cur-gauge')!
          .getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(24);

      const assertCuringHitboxes = () => {
        const eqBtn = card.shadowRoot?.querySelector<HTMLElement>('[data-drying-eq-btn="true"]');
        const eqTip = card.shadowRoot
          ?.querySelector<HTMLElement>("kc-tooltip")
          ?.shadowRoot?.querySelector<HTMLElement>(".kc-tip-btn");
        expect(eqBtn).not.toBeNull();
        expect(eqTip).not.toBeNull();
        const eqRect = eqBtn!.getBoundingClientRect();
        const tipRect = eqTip!.getBoundingClientRect();
        if (Math.abs(eqRect.top - tipRect.top) < 12) {
          expect(eqRect.right).toBeLessThanOrEqual(tipRect.left - 7 + 0.5);
        }
        const rhBtn = card.shadowRoot?.querySelector<HTMLElement>('[data-jar-rh="jar1"]');
        const gaugeBtn = card.shadowRoot?.querySelector<HTMLElement>(
          '[data-jar-id="jar1"] button.cur-gauge',
        );
        expect(rhBtn).not.toBeNull();
        expect(gaugeBtn).not.toBeNull();
        expect(rhBtn!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
          gaugeBtn!.getBoundingClientRect().top + 0.5,
        );
        expect(gaugeBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      };
      wrapper.style.width = "412px";
      await nextFrame(card);
      assertCuringHitboxes();
      wrapper.style.width = "372px";
      await nextFrame(card);

      const logBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-log-burp="true"]');
      expect(logBtn).not.toBeNull();
      expect(logBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(34);
      logBtn!.click();
      await nextFrame(card);
      expect(card.shadowRoot?.querySelector('[data-burp-panel="true"]')).not.toBeNull();
      assertZeroOverflow(haCard!);

      card.shadowRoot!.querySelector<HTMLButtonElement>('[data-burp-confirm="true"]')!.click();
      await nextFrame(card);
      expect(serviceCalls.length).toBe(1);
      expect(String(serviceCalls[0].serviceData?.text)).toContain("Glas 1 — Headbuds");
      expect(card.shadowRoot?.querySelector('[data-last-logged-hint="true"]')).not.toBeNull();

      expect(card.shadowRoot?.querySelector('[data-gauge-legend="true"]')).not.toBeNull();
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard!);
      assertCuringHitboxes();

      // Open drying tooltip and dismiss with Escape inside real Chromium
      const dryingTip = card.shadowRoot!.querySelector<HTMLElement>("kc-tooltip")!;
      dryingTip.shadowRoot!.querySelector<HTMLButtonElement>(".kc-tip-btn")!.click();
      await nextFrame(card);
      expect(dryingTip.hasAttribute("data-open")).toBe(true);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(dryingTip.hasAttribute("data-open")).toBe(false);

      // Reconfigure with show_header: true + decimal target bands + too_dry & unavailable jars at 360px
      const decimalPayload: CuringOverviewPayload = {
        ...payload,
        drying: {
          ...payload.drying!,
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
      const haCard2 = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
      assertZeroOverflow(haCard2!);
      expect(card.shadowRoot?.querySelector(".cur-jar-hint")).not.toBeNull();

      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-log-burp="true"]')?.click();
      await nextFrame(card);
      const tooDryWarn = card.shadowRoot?.querySelector<HTMLElement>(
        '[data-burp-too-dry-warn="true"]',
      );
      expect(tooDryWarn).not.toBeNull();
      expect(tooDryWarn!.querySelector(".kc-alert-body ha-icon")).not.toBeNull();
      expect(getComputedStyle(tooDryWarn!).marginTop).toBe("0px");
      assertZeroOverflow(haCard2!);
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-burp-cancel="true"]')?.click();
      await nextFrame(card);

      card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: false });
      pushEvent({ ...decimalPayload, phase: "curing", phase_day: 12, drying: null });
      await nextFrame(card);
      await waitForShadow(card, '[data-curing-context="true"]');
      assertZeroOverflow(haCard2!);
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

      const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
      assertZeroOverflow(haCard!);

      const headerTitle = card.shadowRoot?.querySelector<HTMLElement>(
        ".kc-card-header .kc-card-title",
      );
      expect(headerTitle).not.toBeNull();
      expect(Number(getComputedStyle(headerTitle!).fontWeight)).toBeGreaterThanOrEqual(600);

      expect(card.shadowRoot?.querySelector('[data-akf-alert="replace"]')).not.toBeNull();
      const dayBtn = card.shadowRoot?.querySelector<HTMLElement>('[data-day-btn="run_day"]');
      const akfResetBtn = card.shadowRoot?.querySelector<HTMLElement>(
        '[data-lifecycle-action="reset_akf"]',
      );
      const akfHoursBtn = card.shadowRoot?.querySelector<HTMLElement>(".run-akf-hours-btn");
      expect(dayBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      expect(akfHoursBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      expect(akfResetBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);

      const runNameLeft = card
        .shadowRoot!.querySelector<HTMLElement>(".run-name")!
        .getBoundingClientRect().left;
      const dayBtnStyle = getComputedStyle(dayBtn!);
      const dayTextLeft =
        dayBtn!.getBoundingClientRect().left + Number.parseFloat(dayBtnStyle.paddingLeft);
      expect(Math.abs(runNameLeft - dayTextLeft)).toBeLessThanOrEqual(1);

      const track = card.shadowRoot?.querySelector<HTMLElement>(".run-akf-track");
      expect(track!.getBoundingClientRect().width).toBeGreaterThan(100);

      akfResetBtn!.click();
      await nextFrame(card);
      const akfBlock = card.shadowRoot?.querySelector<HTMLElement>('[data-akf-block="true"]');
      expect(akfBlock!.querySelector('[data-confirm-action="reset_akf"]')).not.toBeNull();
      assertZeroOverflow(haCard!);

      const finishBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
        '[data-lifecycle-action="finish_drying"]',
      );
      expect(finishBtn).not.toBeNull();
      finishBtn!.click();
      await nextFrame(card);
      expect(
        card.shadowRoot?.querySelector('[data-confirm-action="finish_drying"]'),
      ).not.toBeNull();
      const cancelBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
        '[data-confirm-cancel="true"]',
      );
      expect(card.shadowRoot?.activeElement).toBe(cancelBtn);

      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard!);

      const outsideFocus = document.createElement("button");
      document.body.appendChild(outsideFocus);
      outsideFocus.focus();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      outsideFocus.remove();
      expect(card.shadowRoot?.querySelector('[data-confirm-action="finish_drying"]')).toBeNull();
      expect(card.shadowRoot?.activeElement).toBe(finishBtn);

      expect(
        card.shadowRoot?.querySelector('[data-kpi="stability_current"] .run-open-icon'),
      ).not.toBeNull();
      expect(card.shadowRoot?.querySelector(".run-akf-hours-btn .run-open-icon")).not.toBeNull();

      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard!);
        const akfTip = tipHitbox(
          card.shadowRoot!.querySelector<HTMLElement>('[data-akf-block="true"] kc-tooltip')!,
        );
        const resetRect = card
          .shadowRoot!.querySelector<HTMLElement>('[data-lifecycle-action="reset_akf"]')!
          .getBoundingClientRect();
        expect(rectsOverlap(akfTip, resetRect)).toBe(false);
      }

      card.shadowRoot!.querySelector<HTMLButtonElement>('[data-overview-teaser="energy"]')!.click();
      await nextFrame(card);
      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard!);
        const energyTip = tipHitbox(
          card.shadowRoot!.querySelector<HTMLElement>('[data-energy-block="true"] kc-tooltip')!,
        );
        const wattBtn = card.shadowRoot!.querySelector<HTMLElement>('[data-live-power="true"]')!;
        expect(wattBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
        expect(rectsOverlap(energyTip, wattBtn.getBoundingClientRect())).toBe(false);

        const costValTop = card
          .shadowRoot!.querySelector<HTMLElement>('[data-kpi="run_cost"] .kc-kpi-val')!
          .getBoundingClientRect().top;
        const fcstValTop = card
          .shadowRoot!.querySelector<HTMLElement>('[data-kpi="projected_cost"] .kc-kpi-val')!
          .getBoundingClientRect().top;
        expect(Math.abs(costValTop - fcstValTop)).toBeLessThanOrEqual(1);
      }

      wrapper.style.width = "250px";
      await nextFrame(card);
      const kpiGrid = card.shadowRoot?.querySelector<HTMLElement>(".run-kpi-grid");
      expect(getComputedStyle(kpiGrid!).gridTemplateColumns.trim().split(/\s+/).length).toBe(1);
      assertZeroOverflow(haCard!);

      wrapper.style.width = "620px";
      await nextFrame(card);
      const energyGrid = card.shadowRoot?.querySelector<HTMLElement>(".run-energy-grid");
      expect(getComputedStyle(energyGrid!).gridTemplateColumns.trim().split(/\s+/).length).toBe(2);
      assertZeroOverflow(haCard!);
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
      expect(card.shadowRoot!.querySelector('[data-harvest-slot-alert="open"]')).not.toBeNull();
      wrapper.style.width = "380px";
      await nextFrame(card);
      expect(haCard.getBoundingClientRect().height).toBeLessThan(600);
      wrapper.style.width = "820px";
      await nextFrame(card);

      const overviewTeaser = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-overview-teaser="harvest"]',
      );
      const stabBtn = card.shadowRoot!.querySelector<HTMLElement>(
        'button.kc-kpi-tile[data-kpi="stability_current"]',
      );
      const stabDiv = card.shadowRoot!.querySelector<HTMLElement>(
        'div.kc-kpi-tile[data-kpi="stability_run_avg"]',
      );
      if (stabBtn && stabDiv) {
        const bValTop = stabBtn
          .querySelector<HTMLElement>(".kc-kpi-val")!
          .getBoundingClientRect().top;
        const dValTop = stabDiv
          .querySelector<HTMLElement>(".kc-kpi-val")!
          .getBoundingClientRect().top;
        expect(Math.abs(bValTop - dValTop)).toBeLessThanOrEqual(1);
      }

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

      harvestBlock.querySelector<HTMLButtonElement>('[data-trichome-log-toggle="true"]')!.click();
      harvestBlock.querySelector<HTMLButtonElement>('[data-harvest-target-toggle="true"]')!.click();
      await nextFrame(card);
      expect(harvestBlock.querySelector('[data-trichome-log-form="true"]')).not.toBeNull();
      expect(harvestBlock.querySelector('[data-harvest-target-editor="true"]')).not.toBeNull();

      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);

      harvestBlock.querySelector<HTMLButtonElement>('[data-harvest-slot-pref="any_time"]')!.click();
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
      expect(card.shadowRoot!.activeElement).toBe(
        harvestBlock.querySelector('[data-harvest-target-toggle="true"]'),
      );
      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(harvestBlock.querySelector('[data-trichome-log-form="true"]')).toBeNull();
      expect(card.shadowRoot!.activeElement).toBe(
        harvestBlock.querySelector('[data-trichome-log-toggle="true"]'),
      );

      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);

        const harvestTip = tipHitbox(harvestBlock.querySelector<HTMLElement>("kc-tooltip")!);
        const harvestChipRect = harvestBlock
          .querySelector<HTMLElement>("[data-harvest-window-status]")!
          .getBoundingClientRect();
        expect(rectsOverlap(harvestTip, harvestChipRect)).toBe(false);

        expect(
          harvestBlock.querySelector<HTMLElement>(".run-sec-title")!.getBoundingClientRect().height,
        ).toBeLessThanOrEqual(24);
        const triTitleRect = harvestBlock
          .querySelector<HTMLElement>(".run-trichome-title")!
          .getBoundingClientRect();
        const triBtnRect = harvestBlock
          .querySelector<HTMLElement>('[data-trichome-log-toggle="true"]')!
          .getBoundingClientRect();
        expect(Math.abs(triTitleRect.top - triBtnRect.top)).toBeLessThanOrEqual(10);

        const runDayRect = card
          .shadowRoot!.querySelector<HTMLElement>('[data-day-btn="run_day"]')!
          .getBoundingClientRect();
        const phaseDayRect = card
          .shadowRoot!.querySelector<HTMLElement>('[data-day-btn="phase_day"]')!
          .getBoundingClientRect();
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
      const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
      expect(shiftRow.textContent).toContain("07:30");
      expect(shiftRow.textContent).toContain("09:00");
      expect(card.shadowRoot!.querySelector('[data-phase-plan-due="true"]')).not.toBeNull();
      assertZeroOverflow(haCard);

      card.shadowRoot!.querySelector<HTMLButtonElement>('[data-run-tab="plan"]')!.click();
      const planBlock = await waitForShadow<HTMLElement>(card, '[data-phase-plan-block="true"]');
      expect(planBlock.querySelector(".run-plan-bar")).not.toBeNull();
      expect(planBlock.querySelectorAll("[data-plan-phase]").length).toBe(5);
      assertZeroOverflow(haCard);

      planBlock.querySelector<HTMLButtonElement>('[data-phase-plan-toggle="true"]')!.click();
      await nextFrame(card);
      const editor = planBlock.querySelector<HTMLElement>('[data-phase-plan-editor="true"]');
      expect(editor).not.toBeNull();

      const vegInput = editor!.querySelector<HTMLInputElement>('[data-plan-input="vegetative"]')!;
      vegInput.value = "35";
      vegInput.dispatchEvent(new Event("input"));
      await nextFrame(card);

      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);

      editor!.querySelector<HTMLButtonElement>('[data-phase-plan-save="true"]')!.click();
      await nextFrame(card);
      expect(serviceCalls).toContainEqual(
        expect.objectContaining({
          domain: "kraut_control",
          service: "set_phase_plan",
          serviceData: expect.objectContaining({ vegetative: 35 }),
        }),
      );

      shiftRow.querySelector<HTMLButtonElement>('[data-run-cancel-shift="true"]')!.click();
      await nextFrame(card);
      expect(card.shadowRoot!.querySelector('[data-confirm-action="cancel_shift"]')).not.toBeNull();
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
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

      const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
      assertZeroOverflow(haCard);
      expect(card.shadowRoot!.querySelector("[data-active-limits-banner]")).not.toBeNull();
      expect(
        card.shadowRoot!.querySelector<HTMLElement>("[data-match-count]")?.getAttribute("role"),
      ).toBe("status");
      for (const sel of [
        "[data-scope-select]",
        "[data-mobile-category-select]",
        "[data-expert-toggle]",
        '[data-jump-limit="max_exhaust_speed"]',
        '[data-portability-toggle="e_browser_settings"]',
      ]) {
        const rect = card.shadowRoot!.querySelector<HTMLElement>(sel)!.getBoundingClientRect();
        expect(rect.height).toBeGreaterThanOrEqual(24);
      }

      card
        .shadowRoot!.querySelector<HTMLButtonElement>('[data-jump-limit="max_exhaust_speed"]')!
        .click();
      await waitForShadow<HTMLElement>(card, '[data-pair-id="exhaust_speed"]');
      await nextFrame(card);

      for (const width of [360, 412]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        const row = card.shadowRoot!.querySelector<HTMLElement>(
          '[data-row-key="max_exhaust_speed"]',
        )!;
        const tipHalo = tipHitbox(row.querySelector<HTMLElement>("kc-tooltip")!);
        const decRect = row
          .querySelector<HTMLElement>('[data-step-dec="number.browser_max_exhaust"]')!
          .getBoundingClientRect();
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
      const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;

      const mobileSel = card.shadowRoot!.querySelector<HTMLSelectElement>(
        "[data-mobile-category-select]",
      )!;
      mobileSel.value = "group:quiet_hours";
      mobileSel.dispatchEvent(new Event("change"));
      await waitForShadow<HTMLElement>(card, '[data-inline-switch="switch.browser_quiet"]');
      card.shadowRoot!.querySelector<HTMLButtonElement>("[data-expert-toggle]")!.click();
      await waitForShadow<HTMLSelectElement>(card, '[data-option-select="fusion_strategy"]');
      await nextFrame(card);

      for (const sel of [
        '[data-inline-switch="switch.browser_quiet"]',
        '[data-more-info="switch.browser_quiet"]',
      ]) {
        expect(
          card.shadowRoot!.querySelector<HTMLElement>(sel)!.getBoundingClientRect().height,
        ).toBeGreaterThanOrEqual(24);
      }

      const fusionSel = card.shadowRoot!.querySelector<HTMLSelectElement>(
        '[data-option-select="fusion_strategy"]',
      )!;
      fusionSel.value = "worst_case";
      fusionSel.dispatchEvent(new Event("change"));
      card
        .shadowRoot!.querySelector<HTMLButtonElement>(
          '[data-portability-toggle="e_browser_settings"]',
        )!
        .click();
      await waitForShadow<HTMLElement>(card, '[data-portability-drawer="e_browser_settings"]');
      await nextFrame(card);
      expect(card.shadowRoot!.querySelector('[data-confirm-bar="fusion_strategy"]')).not.toBeNull();
      assertZeroOverflow(haCard);

      // File input inside Export/Import drawer is keyboard-focusable (not display: none)
      const fileInput = card.shadowRoot!.querySelector<HTMLInputElement>("[data-import-file]")!;
      expect(getComputedStyle(fileInput).display).not.toBe("none");
      fileInput.focus();
      expect(card.shadowRoot!.activeElement).toBe(fileInput);

      // Risky import confirm bar uses role="alertdialog", focuses Cancel on open, and restores focus on Escape
      const ta = card.shadowRoot!.querySelector<HTMLTextAreaElement>("[data-import-textarea]")!;
      ta.value = JSON.stringify({ fusion_strategy: "worst_case" });
      ta.dispatchEvent(new Event("input"));
      await nextFrame(card);
      card.shadowRoot!.querySelector<HTMLButtonElement>("[data-import-preview-btn]")!.click();
      const applyBtn = await waitForShadow<HTMLButtonElement>(card, "[data-import-apply-btn]");
      applyBtn.click();
      const importBar = await waitForShadow<HTMLElement>(card, "[data-import-confirm-bar]");
      await nextFrame(card);
      expect(importBar.getAttribute("role")).toBe("alertdialog");
      expect(card.shadowRoot!.activeElement?.hasAttribute("data-import-confirm-cancel")).toBe(true);
      haCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await nextFrame(card);
      expect(card.shadowRoot!.querySelector("[data-import-confirm-bar]")).toBeNull();
      expect(card.shadowRoot!.activeElement?.hasAttribute("data-import-apply-btn")).toBe(true);

      // Desktop 740/840/1280px: Master-Detail rail visible, vertical tablist keyboard nav works
      for (const width of [740, 840, 1280]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
      }

      const rail = card.shadowRoot!.querySelector<HTMLElement>(".sh-rail")!;
      expect(getComputedStyle(rail).display).not.toBe("none");
      const tablist = card.shadowRoot!.querySelector<HTMLElement>('[role="tablist"]')!;
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
      await nextFrame(card);
      expect(card.shadowRoot!.activeElement?.getAttribute("data-nav-tab")).toBe("limits");
      expect(
        card
          .shadowRoot!.querySelector<HTMLElement>('[role="tabpanel"]')
          ?.getAttribute("aria-labelledby"),
      ).toBe("sh-nav-tab-limits");
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await nextFrame(card);
      expect(card.shadowRoot!.activeElement?.getAttribute("data-nav-tab")).toBe("changed");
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

      const root = card.shadowRoot!;
      const haCard = root.querySelector<HTMLElement>("ha-card")!;

      // Harmonized radii: pill header action & scope selector (>= 99px), 10px search/category inputs
      const exportBtnRadius = Number.parseFloat(
        getComputedStyle(root.querySelector<HTMLElement>("[data-portability-toggle]")!)
          .borderRadius,
      );
      expect(exportBtnRadius).toBeGreaterThanOrEqual(99);
      const scopeRadius = Number.parseFloat(
        getComputedStyle(root.querySelector<HTMLElement>("[data-scope-select]")!).borderRadius,
      );
      expect(scopeRadius).toBeGreaterThanOrEqual(99);
      const searchRadius = Number.parseFloat(
        getComputedStyle(root.querySelector<HTMLElement>("[data-settings-search]")!).borderRadius,
      );
      expect(searchRadius).toBeCloseTo(10, 0);
      const mobileCatRadius = Number.parseFloat(
        getComputedStyle(root.querySelector<HTMLElement>("[data-mobile-category-select]")!)
          .borderRadius,
      );
      expect(mobileCatRadius).toBeCloseTo(10, 0);

      // Streamlined context bar omits duplicate growbox heading when scope dropdown is shown
      const contextBar = root.querySelector<HTMLElement>('[data-settings-context-bar="true"]')!;
      expect(contextBar.querySelector(".sh-context-scope")).toBeNull();
      const openTentBtn = contextBar.querySelector<HTMLButtonElement>(
        '[data-open-operational="growbox"]',
      )!;
      expect(openTentBtn.textContent).toContain("Open Shift Tent");

      // Expand gradual shift form -> enter valid target & step -> open confirm bar -> check 360/412/1280
      root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
      await waitForShadow<HTMLElement>(card, '[data-settings-shift-panel="true"]');
      const timeInput = root.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
      timeInput.value = "10:00";
      timeInput.dispatchEvent(new Event("input"));
      const stepInput = root.querySelector<HTMLInputElement>('[data-shift-step-minutes="true"]')!;
      stepInput.value = "25";
      stepInput.dispatchEvent(new Event("input"));
      await nextFrame(card);
      root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
      await waitForShadow<HTMLElement>(card, '[data-shift-confirm-bar="true"]');

      for (const width of [360, 412, 1280]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
      }

      root.querySelector<HTMLButtonElement>('[data-shift-confirm-yes="true"]')!.click();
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
      const cancelShiftBtn = root.querySelector<HTMLButtonElement>(
        '[data-settings-cancel-shift="true"]',
      )!;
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
      root.querySelector<HTMLButtonElement>('[data-shift-cancel-confirm-yes="true"]')!.click();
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

  it("renders Run card Plan & harvest Finish run (Drying) inline confirm bar with zero overflow at 360px", async () => {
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
      const root = card.shadowRoot!;
      const haCard = root.querySelector<HTMLElement>("ha-card")!;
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

  it("renders Run card Finish drying optional Dry yield input (German comma valid + non-numeric invalid) with zero overflow at 360px", async () => {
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
      const root = card.shadowRoot!;
      const haCard = root.querySelector<HTMLElement>("ha-card")!;
      root.querySelector<HTMLButtonElement>('[data-lifecycle-action="finish_curing"]')!.click();
      const input = await waitForShadow<HTMLInputElement>(card, "#run-dry-yield-input");
      await nextFrame(card);
      expect(input.type).toBe("text");
      expect(input.getAttribute("inputmode")).toBe("decimal");
      assertZeroOverflow(haCard);

      const confirmBtn = root.querySelector<HTMLButtonElement>(
        '[data-confirm-yes="finish_curing"]',
      )!;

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
});
