/**
 * Real-Chromium Vitest Browser Mode tests for `custom:kraut-control-settings-card`,
 * `custom:kraut-control-run-card` (lifecycle, harvest readiness, phase plan, shift),
 * `custom:kraut-control-irrigation-card`, and `custom:kraut-control-curing-card`.
 */

import { expect, test } from "vitest";

import { KrautControlCuringCard } from "../../src/cards/curing/curing-card.ts";
import { KrautControlIrrigationCard } from "../../src/cards/irrigation/irrigation-card.ts";
import { KrautControlRunCard } from "../../src/cards/run/run-card.ts";
import { KrautControlSettingsCard } from "../../src/cards/settings/settings-card.ts";
import type {
  CuringOverviewPayload,
  IrrigationOverviewPayload,
  RunOverviewPayload,
  SettingsCatalogPayload,
} from "../../src/types.ts";
import { assertZeroOverflow, mountInWrapper, nextFrame, waitForShadow } from "./_helpers.ts";

test("kraut-control-irrigation-card renders VWC bullet gauge, drift chips, inline confirm bar, and zero overflow at 412px/360px in real Chromium", async () => {
  const payload: IrrigationOverviewPayload = {
    found: true,
    language: "de",
    entry_id: "e1",
    growbox: "Flower Tent 1",
    phase: "late_flower",
    phase_label: "Späte Blüte / Reife",
    operating_mode: "autopilot",
    server_now_utc: new Date().toISOString(),
    zones: [
      {
        zone_id: "z1",
        name: "Coco Drip Zone",
        substrate: "coco_rockwool",
        substrate_label: "Coco / Steinwolle",
        mode: "moisture_autopilot",
        mode_label: "Pulse & Soak",
        status: "idle",
        status_label: "Bereit",
        severity: "ok",
        is_locked: false,
        lockout_reason: null,
        is_pulsing: false,
        is_soaking: false,
        pulse_ends_at_iso: null,
        soak_until_iso: null,
        last_watered_iso: new Date(Date.now() - 45 * 60_000).toISOString(),
        pulses_in_cycle: 0,
        advisor_recommendation: null,
        has_vwc_sensor: true,
        vwc_pct: 46.5,
        vwc_unavailable: false,
        target_vwc_band: [35, 62],
        daily_runtime_s: 36,
        daily_max_s: 180,
        daily_budget_pct: 20,
        pulse_seconds: 15,
        effective_pulse_seconds: 15,
        interval_hours: 24,
        next_interval_at_iso: null,
        nutrient_drift: true,
        reservoir_empty: false,
        leak_detected: false,
        leak_sensor_unavailable: false,
        ec: {
          value: 1.85,
          min: 0.4,
          max: 3.2,
          unit: "mS/cm",
          status: "ok",
          entity_id: "sensor.coco_ec",
        },
        ph: {
          value: 5.95,
          min: 5.4,
          max: 6.8,
          unit: "",
          status: "ok",
          entity_id: "sensor.coco_ph",
        },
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
        can_water_now: true,
        can_reset_lockout: false,
      },
      {
        zone_id: "z2",
        name: "Living Soil Bed",
        substrate: "living_soil",
        substrate_label: "Living Soil",
        mode: "moisture_autopilot",
        mode_label: "Pulse & Soak",
        status: "locked_no_moisture_response",
        status_label: "Gesperrt (kein Feuchteanstieg)",
        severity: "error",
        is_locked: true,
        lockout_reason: "kein Bodenfeuchte-Anstieg nach Bewässerung",
        is_pulsing: false,
        is_soaking: false,
        pulse_ends_at_iso: null,
        soak_until_iso: null,
        last_watered_iso: null,
        pulses_in_cycle: 0,
        advisor_recommendation: null,
        has_vwc_sensor: true,
        vwc_pct: 41.0,
        vwc_unavailable: false,
        target_vwc_band: [45, 56],
        daily_runtime_s: 150,
        daily_max_s: 180,
        daily_budget_pct: 83.3,
        pulse_seconds: 12,
        effective_pulse_seconds: 12,
        interval_hours: 24,
        next_interval_at_iso: null,
        nutrient_drift: false,
        reservoir_empty: false,
        leak_detected: false,
        leak_sensor_unavailable: false,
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
      },
    ],
  };

  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Flower Tent 1", language: "de", show_header: false });
  const { wrapper, cleanup } = mountInWrapper(412, card);

  let pushPayload: ((p: IrrigationOverviewPayload) => void) | null = null;
  try {
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {},
      connection: {
        subscribeMessage: async <T>(cb: (event: T) => void) => {
          pushPayload = cb as unknown as (p: IrrigationOverviewPayload) => void;
          cb(payload as unknown as T);
          return () => {};
        },
      },
      callWS: async <T>() => payload as unknown as T,
    };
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
    expect(pushPayload).not.toBeNull();
    pushPayload!({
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
        {
          ...payload.zones[1],
          vwc_pct: 100,
        },
      ],
    });
    await nextFrame(card);
    assertZeroOverflow(haCard!);

    // Verify real clamped needle geometry at both 0% (z1) and 100% (z2) extremes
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
    const rectsOverlap = (
      a: { left: number; right: number; top: number; bottom: number },
      b: { left: number; right: number; top: number; bottom: number },
    ): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

    const tipHitbox = (tipHost: HTMLElement) => {
      const r = tipHost
        .shadowRoot!.querySelector<HTMLElement>(".kc-tip-btn")!
        .getBoundingClientRect();
      return { left: r.left - 7, right: r.right + 7, top: r.top - 7, bottom: r.bottom + 7 };
    };

    pushPayload!({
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

test("kraut-control-curing-card renders 60/60 equilibrium, RH bullet gauges, legend, burp badge, and interactive picker with zero overflow at 360px", async () => {
  const payload: CuringOverviewPayload = {
    found: true,
    language: "de",
    entry_id: "e_dry",
    growbox: "Trockenzelt 60/60",
    phase: "drying",
    phase_label: "Trocknung (60/60)",
    phase_day: 4,
    operating_mode: "autopilot",
    status_entity_id: "sensor.trockenzelt_status",
    server_now_utc: "2026-12-18T20:00:00+00:00",
    drying: {
      drying_day: 4,
      typical_days_band: [10, 14],
      equilibrium_hours: 14.5,
      equilibrium_target_hours: 24.0,
      equilibrium_pct: 60.4,
      equilibrium_ready: false,
      equilibrium_state: "holding",
      equilibrium_rh_band: [58, 62],
      canopy_rh_pct: 59.5,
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
    },
    containers: [
      {
        container_id: "jar1",
        name: "Glas 1 — Headbuds",
        humidity_pct: 65.2,
        temperature_c: 19.4,
        has_temp_sensor: true,
        target_rh_band: [58, 62],
        burp_alert_rh_pct: 64.0,
        burp_needed: true,
        rh_status: "burp_needed",
        entities: {
          humidity: "sensor.jar1_rh",
          burp_needed: "binary_sensor.jar1_burp",
          temperature: "sensor.jar1_temp",
        },
      },
      {
        container_id: "jar2",
        name: "Glas 2 — Popcorn",
        humidity_pct: 60.4,
        temperature_c: null,
        has_temp_sensor: false,
        target_rh_band: [58, 62],
        burp_alert_rh_pct: 64.0,
        burp_needed: false,
        rh_status: "in_band",
        entities: {
          humidity: "sensor.jar2_rh",
          burp_needed: "binary_sensor.jar2_burp",
          temperature: null,
        },
      },
    ],
    burp_needed_count: 1,
  };

  const loggedCalls: Array<Record<string, unknown>> = [];
  let pushCuringPayload: ((next: CuringOverviewPayload) => void) | null = null;
  const curingConn = {
    subscribeMessage: async <T = unknown>(cb: (event: T) => void) => {
      pushCuringPayload = cb as unknown as (next: CuringOverviewPayload) => void;
      queueMicrotask(() => cb(payload as unknown as T));
      return () => {};
    },
  };
  const card = new KrautControlCuringCard();
  card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: false });
  const { wrapper, cleanup } = mountInWrapper(372, card);

  try {
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {},
      connection: curingConn,
      callWS: async <T>() => payload as unknown as T,
      callService: async (_domain, _service, data) => {
        loggedCalls.push(data ?? {});
      },
    };
    await waitForShadow(card, ".cur-gauge-needle");

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    assertZeroOverflow(haCard!);

    // Real bullet-gauge track, too-dry zone, burp tick, and needle geometry
    const track = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-track");
    const tooDryZone = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-too-dry");
    const burpTick = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-burp-tick");
    const needle = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-needle");
    expect(track!.getBoundingClientRect().width).toBeGreaterThan(200);
    expect(tooDryZone!.getBoundingClientRect().width).toBeGreaterThan(10);
    expect(burpTick!.getBoundingClientRect().height).toBeGreaterThanOrEqual(12);
    expect(needle!.getBoundingClientRect().width).toBeGreaterThanOrEqual(10);

    // Top-first burp alert banner, WCAG 2.5.8 touch targets, and zero hitbox overlaps
    expect(card.shadowRoot?.querySelector('[data-burp-banner="true"]')).not.toBeNull();
    const jar1Pill = card.shadowRoot?.querySelector<HTMLElement>(
      '[data-jar-status-pill="jar1"].is-error',
    );
    expect(jar1Pill).not.toBeNull();
    expect(jar1Pill!.getAttribute("role")).toBeNull();
    expect(jar1Pill!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    const jar1Temp = card.shadowRoot?.querySelector<HTMLElement>('[data-jar-temp="jar1"]');
    expect(jar1Temp!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    const jar1GaugeBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-jar-id="jar1"] button.cur-gauge',
    );
    expect(jar1GaugeBtn).not.toBeNull();
    expect(jar1GaugeBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    // Check 0px hitbox overlap at 412px and 360px (including <kc-tooltip> 7px halo)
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

    const confirmBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-burp-confirm="true"]',
    );
    expect(confirmBtn).not.toBeNull();
    confirmBtn!.click();
    await nextFrame(card);
    expect(loggedCalls.length).toBe(1);
    expect(String(loggedCalls[0].text)).toContain("Glas 1 — Headbuds");
    expect(card.shadowRoot?.querySelector('[data-last-logged-hint="true"]')).not.toBeNull();

    // 360px mobile baseline with header + decimal target bands + too_dry/unavailable/reset_high_rh states: zero overflow
    expect(card.shadowRoot?.querySelector('[data-gauge-legend="true"]')).not.toBeNull();
    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard!);
    assertCuringHitboxes();

    // Open drying tooltip and dismiss with Escape inside real Chromium
    const dryingTip = card.shadowRoot?.querySelector<HTMLElement>("kc-tooltip");
    expect(dryingTip).not.toBeNull();
    const tipBtn = dryingTip!.shadowRoot?.querySelector<HTMLButtonElement>(".kc-tip-btn");
    expect(tipBtn).not.toBeNull();
    tipBtn!.click();
    await nextFrame(card);
    expect(dryingTip!.hasAttribute("data-open")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(card);
    expect(dryingTip!.hasAttribute("data-open")).toBe(false);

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
    expect(pushCuringPayload).not.toBeNull();
    pushCuringPayload!(decimalPayload);
    await nextFrame(card);
    await waitForShadow(card, ".kc-card-header");
    await waitForShadow(card, ".cur-jar-hint");
    const haCard2 = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    assertZeroOverflow(haCard2!);
    expect(card.shadowRoot?.querySelector(".cur-jar-hint")).not.toBeNull();

    // Open burp picker on too_dry jar and verify styled .kc-alert-body warning with 0px margin-top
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

    // Curing phase context header at 360px
    const curingPhasePayload: CuringOverviewPayload = {
      ...decimalPayload,
      phase: "curing",
      phase_day: 12,
      drying: null,
    };
    card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: false });
    pushCuringPayload!(curingPhasePayload);
    await nextFrame(card);
    await waitForShadow(card, '[data-curing-context="true"]');
    assertZeroOverflow(haCard2!);
  } finally {
    cleanup();
  }
});

test("kraut-control-run-card renders stability, energy, AKF bar, tooltips, touch targets, and responsive layouts with zero overflow", async () => {
  const payload: RunOverviewPayload = {
    found: true,
    language: "de",
    entry_id: "e_run",
    growbox: "Blütezelt 1",
    run_id: "run-4",
    run_name: "Winter Northern Kraut #4",
    phase: "late_flower",
    phase_label: "Späte Blüte / Reifung",
    phase_day: 14,
    run_day: 85,
    genetics_type: "photoperiod",
    stability_current_pct: 80.3,
    stability_run_avg_pct: 88.9,
    stability_level: "warn",
    limiting_factor: "temperature",
    energy: {
      live_power_w: 342,
      live_power_entity_id: "sensor.tent_1_power",
      run_energy_kwh: 184.6,
      lifetime_energy_kwh: 612.4,
      run_cost: 59.07,
      projected_cost: 68.92,
      projected_total_kwh: 215.4,
      avg_daily_cost: 0.79,
      assumed_remaining_days: 7,
      warmup_complete: true,
      warmup_remaining_hours: 0,
      currency: "EUR",
      tariff_per_kwh: 0.3245,
      run_energy_entity_id: "sensor.run_e",
      lifetime_energy_entity_id: "sensor.tot_e",
      run_cost_entity_id: "sensor.run_c",
      projected_cost_entity_id: "sensor.proj_c",
    },
    carbon_filter: {
      wear_hours: 7650,
      max_hours: 8000,
      wear_pct: 95.6,
      status: "replace",
      current_multiplier: 1.25,
      canopy_rh_pct: 65.0,
      entity_id: "sensor.t1_akf",
    },
    entities: {
      status: "sensor.t1_status",
      growth_phase: "select.t1_phase",
      phase_day: "sensor.t1_pday",
      run_day: "sensor.t1_rday",
      stability_score: "sensor.t1_stab",
    },
  };

  const card = new KrautControlRunCard();
  card.setConfig({ growbox: "Blütezelt 1", language: "de", show_header: true });
  const { wrapper, cleanup } = mountInWrapper(372, card);

  try {
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {},
      callWS: async <T>() => payload as unknown as T,
    };
    await waitForShadow(card, ".run-akf-track");

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    assertZeroOverflow(haCard!);

    // Standalone header uses styled .kc-card-title & .kc-badge
    const headerTitle = card.shadowRoot?.querySelector<HTMLElement>(
      ".kc-card-header .kc-card-title",
    );
    expect(headerTitle).not.toBeNull();
    expect(Number(getComputedStyle(headerTitle!).fontWeight)).toBeGreaterThanOrEqual(600);

    // Top-first overdue AKF alert + touch targets >= 28px/32px on Overview tab
    expect(card.shadowRoot?.querySelector('[data-akf-alert="replace"]')).not.toBeNull();
    const dayBtn = card.shadowRoot?.querySelector<HTMLElement>('[data-day-btn="run_day"]');
    const akfResetBtn = card.shadowRoot?.querySelector<HTMLElement>(
      '[data-lifecycle-action="reset_akf"]',
    );
    const akfHoursBtn = card.shadowRoot?.querySelector<HTMLElement>(".run-akf-hours-btn");
    expect(dayBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    expect(akfHoursBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    expect(akfResetBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);

    // Run Day trigger aligns pixel-flush with the Run title above it
    const runNameLeft = card
      .shadowRoot!.querySelector<HTMLElement>(".run-name")!
      .getBoundingClientRect().left;
    const dayBtnStyle = getComputedStyle(dayBtn!);
    const dayTextLeft =
      dayBtn!.getBoundingClientRect().left + Number.parseFloat(dayBtnStyle.paddingLeft);
    expect(Math.abs(runNameLeft - dayTextLeft)).toBeLessThanOrEqual(1);

    // Real AKF bar geometry & contextual AKF confirmation interaction
    const track = card.shadowRoot?.querySelector<HTMLElement>(".run-akf-track");
    expect(track!.getBoundingClientRect().width).toBeGreaterThan(100);

    akfResetBtn!.click();
    await nextFrame(card);
    const akfBlock = card.shadowRoot?.querySelector<HTMLElement>('[data-akf-block="true"]');
    expect(akfBlock!.querySelector('[data-confirm-action="reset_akf"]')).not.toBeNull();
    assertZeroOverflow(haCard!);

    // Lifecycle confirm at 360px mobile baseline with focus management & Escape restore
    const finishBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="finish_drying"]',
    );
    expect(finishBtn).not.toBeNull();
    finishBtn!.click();
    await nextFrame(card);
    expect(card.shadowRoot?.querySelector('[data-confirm-action="finish_drying"]')).not.toBeNull();
    const cancelBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-confirm-cancel="true"]',
    );
    expect(card.shadowRoot?.activeElement).toBe(cancelBtn);

    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard!);

    // Escape closes confirm bar and restores focus to trigger (even when focus leaves ha-card)
    const outsideFocus = document.createElement("button");
    document.body.appendChild(outsideFocus);
    outsideFocus.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(card);
    outsideFocus.remove();
    expect(card.shadowRoot?.querySelector('[data-confirm-action="finish_drying"]')).toBeNull();
    expect(card.shadowRoot?.activeElement).toBe(finishBtn);

    // Clickable stability & AKF hours expose open-in-new drill-down icons
    expect(
      card.shadowRoot?.querySelector('[data-kpi="stability_current"] .run-open-icon'),
    ).not.toBeNull();
    expect(card.shadowRoot?.querySelector(".run-akf-hours-btn .run-open-icon")).not.toBeNull();

    // Verify 0px hitbox overlap for DE AKF & Energy <kc-tooltip> (-7px halo) vs right-side buttons at 360px & 412px
    const rectsOverlap = (
      a: { left: number; right: number; top: number; bottom: number },
      b: { left: number; right: number; top: number; bottom: number },
    ): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const tipHitbox = (tipHost: HTMLElement) => {
      const r = tipHost
        .shadowRoot!.querySelector<HTMLElement>(".kc-tip-btn")!
        .getBoundingClientRect();
      return { left: r.left - 7, right: r.right + 7, top: r.top - 7, bottom: r.bottom + 7 };
    };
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

    // Switch to Energy tab via teaser and verify touch target, tooltip clearance, and responsive widths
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

      // Run cost & Forecast KPI tiles align to <= 1px baseline delta
      const costValTop = card
        .shadowRoot!.querySelector<HTMLElement>('[data-kpi="run_cost"] .kc-kpi-val')!
        .getBoundingClientRect().top;
      const fcstValTop = card
        .shadowRoot!.querySelector<HTMLElement>('[data-kpi="projected_cost"] .kc-kpi-val')!
        .getBoundingClientRect().top;
      expect(Math.abs(costValTop - fcstValTop)).toBeLessThanOrEqual(1);
    }

    // Very narrow <= 265px container collapses KPI grid to 1 column with zero overflow
    wrapper.style.width = "250px";
    await nextFrame(card);
    const kpiGrid = card.shadowRoot?.querySelector<HTMLElement>(".run-kpi-grid");
    const narrowCols = getComputedStyle(kpiGrid!).gridTemplateColumns.trim().split(/\s+/);
    expect(narrowCols.length).toBe(1);
    assertZeroOverflow(haCard!);

    // Wide container renders paired Energy KPIs in 2 clean columns with zero overflow
    wrapper.style.width = "620px";
    await nextFrame(card);
    const energyGrid = card.shadowRoot?.querySelector<HTMLElement>(".run-energy-grid");
    const colTracks = getComputedStyle(energyGrid!).gridTemplateColumns.trim().split(/\s+/);
    expect(colTracks.length).toBe(2);
    assertZeroOverflow(haCard!);
  } finally {
    cleanup();
  }
});

test("kraut-control-settings-card renders cleanly at 360px mobile and 820px desktop with zero horizontal overflow", async () => {
  const payload: SettingsCatalogPayload = {
    found: true,
    language: "en",
    scope: "all",
    integration_url: "/config/integrations/integration/kraut_control",
    global_group: {
      key: "global",
      title: "All Growboxes (Global)",
      icon: "mdi:earth",
      configured: true,
      modified_count: 0,
      deep_link: "/config/integrations/integration/kraut_control",
      rows: [
        {
          id: "global:register_sidebar_dashboard",
          key: "register_sidebar_dashboard",
          group: "global",
          label: "Sidebar dashboard",
          description: "Automatically register the KrautControl Lovelace dashboard.",
          source: "options",
          source_label: "Options",
          menu_path: "Integration → Configure → Climate, Light & Dashboard",
          deep_link: "/config/integrations/integration/kraut_control",
          value_display: "On",
          default_display: "On",
          is_modified: false,
          is_expert: false,
          requires_reload: false,
          keywords: "sidebar dashboard",
        },
      ],
    },
    growboxes: [
      {
        entry_id: "e_browser_settings",
        name: "Browser Tent",
        phase: "early_flower",
        phase_label: "Early / Mid Flower",
        operating_mode: "autopilot",
        operating_mode_label: "Autopilot",
        modified_count: 1,
        groups: [
          {
            key: "exhaust",
            title: "Exhaust & Carbon Filter",
            icon: "mdi:fan",
            configured: true,
            modified_count: 1,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "e_browser_settings:min_exhaust_speed",
                key: "min_exhaust_speed",
                group: "exhaust",
                label: "Minimum exhaust speed",
                description: "Lower odor-control exhaust floor.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "25%",
                default_display: "25%",
                unit: "%",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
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
              },
              {
                id: "e_browser_settings:max_exhaust_speed",
                key: "max_exhaust_speed",
                group: "exhaust",
                label: "Maximum exhaust speed",
                description: "Upper exhaust noise cap.",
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
              },
            ],
          },
          {
            key: "light_photoperiod",
            title: "Light & Photoperiod",
            icon: "mdi:white-balance-sunny",
            configured: true,
            modified_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "e_browser_settings:light_intensity_mode",
                key: "light_intensity_mode",
                group: "light_photoperiod",
                label: "Light intensity mode",
                description: "Choose fixed max %, phase preset, or PPFD target loop.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "Manual max %",
                default_display: "Manual max %",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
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
              },
            ],
          },
          {
            key: "quiet_hours",
            title: "Quiet Hours",
            icon: "mdi:weather-night",
            configured: true,
            modified_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "e_browser_settings:quiet_hours_enabled",
                key: "quiet_hours_enabled",
                group: "quiet_hours",
                label: "Quiet-hours schedule",
                description: "Arms quiet hours fan cap.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "On",
                default_display: "Off",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "quiet hours",
                entity_control: {
                  entity_id: "switch.browser_quiet",
                  domain: "switch",
                  disabled_in_registry: false,
                  default_value: false,
                },
              },
              {
                id: "e_browser_settings:quiet_hours_start",
                key: "quiet_hours_start",
                group: "quiet_hours",
                label: "Quiet-hours start",
                description: "Start of quiet hours.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "21:30",
                default_display: "22:00",
                is_modified: true,
                is_expert: false,
                requires_reload: false,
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
              },
              {
                id: "e_browser_settings:fusion_strategy",
                key: "fusion_strategy",
                group: "quiet_hours",
                label: "Sensor fusion strategy",
                description: "Mid-run risky option.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "Average",
                default_display: "Average",
                is_modified: false,
                is_expert: true,
                requires_reload: false,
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
              },
            ],
          },
          {
            key: "curing",
            title: "Curing Containers",
            icon: "mdi:jar-outline",
            configured: false,
            modified_count: 0,
            add_hint: "No curing containers configured.",
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [],
          },
        ],
      },
    ],
  };

  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
  const { wrapper, cleanup } = mountInWrapper(360, card);

  try {
    card.hass = {
      language: "en",
      user: { is_admin: true },
      states: {
        "number.browser_min_exhaust": { state: "25" },
        "number.browser_max_exhaust": { state: "80" },
        "select.browser_light_mode": { state: "manual_percent" },
        "switch.browser_quiet": { state: "on" },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/export_settings") {
          return {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: "Browser Tent",
            entry_id: "e_browser_settings",
            diff_count: 1,
            diff: { quiet_hours_start: "21:30" },
            all_settings: { quiet_hours_start: "21:30" },
          } as unknown as T;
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
          } as unknown as T;
        }
        return payload as unknown as T;
      },
    };
    await waitForShadow<HTMLElement>(card, '[data-row-key="light_intensity_mode"]');
    await nextFrame(card);

    // 360px mobile: mobile category selector + Tier-1 active-limits banner with zero horizontal overflow
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    assertZeroOverflow(haCard);
    expect(card.shadowRoot!.querySelector("[data-active-limits-banner]")).not.toBeNull();

    // Touch targets >= 24px (WCAG 2.5.8) & status live region on match counter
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

    // Jump via Tier-1 banner into Exhaust (paired Min/Max range row) and check zero hitbox overlap at 360px & 412px
    card
      .shadowRoot!.querySelector<HTMLButtonElement>('[data-jump-limit="max_exhaust_speed"]')!
      .click();
    await waitForShadow<HTMLElement>(card, '[data-pair-id="exhaust_speed"]');
    await nextFrame(card);

    const rectsOverlap = (
      a: { left: number; right: number; top: number; bottom: number },
      b: { left: number; right: number; top: number; bottom: number },
    ): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

    for (const width of [360, 412]) {
      wrapper.style.width = `${width}px`;
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const row = card.shadowRoot!.querySelector<HTMLElement>(
        '[data-row-key="max_exhaust_speed"]',
      )!;
      const tipBtn = row
        .querySelector<HTMLElement>("kc-tooltip")!
        .shadowRoot!.querySelector<HTMLElement>(".kc-tip-btn")!
        .getBoundingClientRect();
      const tipHalo = {
        left: tipBtn.left - 7,
        right: tipBtn.right + 7,
        top: tipBtn.top - 7,
        bottom: tipBtn.bottom + 7,
      };
      const decRect = row
        .querySelector<HTMLElement>('[data-step-dec="number.browser_max_exhaust"]')!
        .getBoundingClientRect();
      expect(rectsOverlap(tipHalo, decRect)).toBe(false);
    }

    // Navigate to Quiet Hours via mobile selector, enable Expert toggle, open mid-run confirm bar & Export/Import drawer at 360px
    wrapper.style.width = "360px";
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
      const rect = card.shadowRoot!.querySelector<HTMLElement>(sel)!.getBoundingClientRect();
      expect(rect.height).toBeGreaterThanOrEqual(24);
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

    // 840px & 1280px desktop: Master-Detail rail visible, vertical tablist keyboard nav works, zero horizontal overflow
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

test("kraut-control-run-card renders Harvest Readiness UI with trichome logger and harvest-slot indicator cleanly at 820px and 360px", async () => {
  const serviceCalls: Array<{
    domain: string;
    service: string;
    data?: Record<string, unknown>;
    target?: Record<string, unknown>;
  }> = [];

  const payload: RunOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e_harvest",
    growbox: "Harvest Tent",
    run_id: "run-h1",
    run_name: "Autumn Harvest Run",
    phase: "late_flower",
    phase_label: "Late Flower",
    phase_day: 18,
    run_day: 92,
    genetics_type: "photoperiod",
    stability_current_pct: 91.5,
    stability_run_avg_pct: 93.2,
    stability_level: "good",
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
  };

  const card = new KrautControlRunCard();
  card.setConfig({ growbox: "Harvest Tent", language: "en", show_header: true });
  const { wrapper, cleanup } = mountInWrapper(820, card);

  try {
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => payload as unknown as T,
      callService: async (domain, service, data, target) => {
        serviceCalls.push({ domain, service, data, target });
      },
    };

    const haCard = await waitForShadow<HTMLElement>(card, "ha-card");
    // Overview tab keeps resting card compact (< 600px at 380px sidebar width) while pinning open harvest slot alert at Tier 1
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
    // Polymorphic <button class="kc-kpi-tile"> and <div class="kc-kpi-tile"> align identically on Overview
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

    // Jump to Plan & Harvest tab via overview teaser
    overviewTeaser.click();
    const harvestBlock = await waitForShadow<HTMLElement>(card, '[data-harvest-readiness="true"]');
    expect(harvestBlock.querySelector('[data-harvest-window-status="in_window"]')).not.toBeNull();
    expect(harvestBlock.querySelector('[data-expected-harvest-day="63"]')).not.toBeNull();
    expect(harvestBlock.querySelector('[data-trichome-summary="true"]')).not.toBeNull();
    expect(harvestBlock.querySelector(".run-trichome-bar")).not.toBeNull();
    expect(harvestBlock.querySelector('[data-drying-readiness="ready"]')).not.toBeNull();
    expect(harvestBlock.querySelector('[data-harvest-slot-hint="open"]')).not.toBeNull();
    assertZeroOverflow(haCard);

    // Open inline trichome logger + harvest target editor and verify 360px zero overflow
    harvestBlock.querySelector<HTMLButtonElement>('[data-trichome-log-toggle="true"]')!.click();
    harvestBlock.querySelector<HTMLButtonElement>('[data-harvest-target-toggle="true"]')!.click();
    await nextFrame(card);
    expect(harvestBlock.querySelector('[data-trichome-log-form="true"]')).not.toBeNull();
    expect(harvestBlock.querySelector('[data-harvest-target-editor="true"]')).not.toBeNull();

    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard);

    // Switch harvest slot preference and verify update_run_metadata service call
    harvestBlock.querySelector<HTMLButtonElement>('[data-harvest-slot-pref="any_time"]')!.click();
    await nextFrame(card);
    expect(serviceCalls).toContainEqual(
      expect.objectContaining({
        domain: "kraut_control",
        service: "update_run_metadata",
        data: expect.objectContaining({ harvest_slot_preference: "any_time" }),
      }),
    );
    assertZeroOverflow(haCard);

    // Escape closes the focused target editor first, then the remaining trichome logger, restoring focus each time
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

    // Verify 0px hitbox overlap for <kc-tooltip> (-7px halo) and .run-day-btn at 360px & 412px
    const rectsOverlap = (
      a: { left: number; right: number; top: number; bottom: number },
      b: { left: number; right: number; top: number; bottom: number },
    ): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

    const tipHitbox = (tipHost: HTMLElement) => {
      const r = tipHost
        .shadowRoot!.querySelector<HTMLElement>(".kc-tip-btn")!
        .getBoundingClientRect();
      return { left: r.left - 7, right: r.right + 7, top: r.top - 7, bottom: r.bottom + 7 };
    };

    for (const width of [360, 412]) {
      wrapper.style.width = `${width}px`;
      await nextFrame(card);
      assertZeroOverflow(haCard);

      const harvestTip = tipHitbox(harvestBlock.querySelector<HTMLElement>("kc-tooltip")!);
      const harvestChipRect = harvestBlock
        .querySelector<HTMLElement>("[data-harvest-window-status]")!
        .getBoundingClientRect();
      expect(rectsOverlap(harvestTip, harvestChipRect)).toBe(false);

      // Harvest & Trichome headers stay crisp on one line (no awkward button wrap at 360px/412px)
      const harvestTitle = harvestBlock.querySelector<HTMLElement>(".run-sec-title")!;
      expect(harvestTitle.getBoundingClientRect().height).toBeLessThanOrEqual(24);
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

test("kraut-control-run-card renders active lights-on shift row and editable Phase Plan timeline with zero overflow at 360px", async () => {
  const serviceCalls: Array<{
    domain: string;
    service: string;
    data?: Record<string, unknown>;
    target?: Record<string, unknown>;
  }> = [];

  const payload: RunOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e_plan",
    growbox: "Plan Tent",
    run_id: "run-p1",
    run_name: "Planned Photoperiod Run",
    phase: "vegetative",
    phase_label: "Vegetative",
    phase_day: 29,
    run_day: 42,
    genetics_type: "photoperiod",
    stability_current_pct: 94.0,
    stability_run_avg_pct: 92.5,
    stability_level: "good",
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
  };

  const card = new KrautControlRunCard();
  card.setConfig({ growbox: "Plan Tent", language: "en", show_header: true });
  const { wrapper, cleanup } = mountInWrapper(820, card);

  try {
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => payload as unknown as T,
      callService: async (domain, service, data, target) => {
        serviceCalls.push({ domain, service, data, target });
      },
    };

    const shiftRow = await waitForShadow<HTMLElement>(card, '[data-run-lights-on-shift="true"]');
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(shiftRow.textContent).toContain("07:30");
    expect(shiftRow.textContent).toContain("09:00");
    // Tier-1 due alert is pinned at the top of the card before switching to Plan tab
    expect(card.shadowRoot!.querySelector('[data-phase-plan-due="true"]')).not.toBeNull();
    assertZeroOverflow(haCard);

    // Switch to Plan tab and verify proportional bar & flat phase divider list
    card.shadowRoot!.querySelector<HTMLButtonElement>('[data-run-tab="plan"]')!.click();
    const planBlock = await waitForShadow<HTMLElement>(card, '[data-phase-plan-block="true"]');
    expect(planBlock.querySelector(".run-plan-bar")).not.toBeNull();
    expect(planBlock.querySelectorAll("[data-plan-phase]").length).toBe(5);
    assertZeroOverflow(haCard);

    // Open inline Phase Plan editor, edit vegetative duration, check 360px zero overflow, and save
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
        data: expect.objectContaining({ vegetative: 35 }),
      }),
    );

    // Clicking Cancel Shift opens accessible inline confirm bar at 360px with zero overflow
    shiftRow.querySelector<HTMLButtonElement>('[data-run-cancel-shift="true"]')!.click();
    await nextFrame(card);
    expect(card.shadowRoot!.querySelector('[data-confirm-action="cancel_shift"]')).not.toBeNull();
    assertZeroOverflow(haCard);
  } finally {
    cleanup();
  }
});
