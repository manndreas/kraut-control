import assert from "node:assert/strict";
import { render } from "lit";
import { describe, test, vi } from "vitest";

import {
  type IrrigationConfirmAction,
  type IrrigationZoneRenderContext,
  renderIrrigationZone,
} from "../src/cards/irrigation/render_zone.ts";
import { resolveCardLabels, tCard } from "../src/cards/shared.ts";
import {
  IRRIGATION_CARD_I18N,
  type IrrigationCardI18nKey,
} from "../src/generated/i18n/irrigation_card.ts";
import type { IrrigationOverviewPayload, IrrigationZonePayload, NumberBand } from "../src/types.ts";
import {
  makeIrrigationPayload as makePayload,
  makeIrrigationZone as makeZone,
} from "./fixtures/payloads.ts";

const NOW_MS = Date.parse("2026-12-18T20:15:00Z");

interface RenderHarness {
  host: HTMLDivElement;
  root: HTMLElement;
  onOpenMoreInfo: ReturnType<typeof vi.fn<(entityId: string) => void>>;
  onOpenConfirm: ReturnType<
    typeof vi.fn<(zoneId: string, action: IrrigationConfirmAction) => void>
  >;
  onCancelConfirm: ReturnType<typeof vi.fn<() => void>>;
  onExecuteConfirm: ReturnType<
    typeof vi.fn<(zone: IrrigationZonePayload, action: IrrigationConfirmAction) => void>
  >;
  onDismissError: ReturnType<typeof vi.fn<(zoneId: string) => void>>;
}

function renderZone(
  zoneOverrides: Partial<IrrigationZonePayload> = {},
  ctxOverrides: Partial<IrrigationZoneRenderContext> = {},
  payloadOverrides: Partial<IrrigationOverviewPayload> = {},
): RenderHarness {
  const zone = makeZone(zoneOverrides);
  const lang = ctxOverrides.lang ?? payloadOverrides.language ?? "en";
  const data =
    ctxOverrides.data ?? makePayload({ language: lang, zones: [zone], ...payloadOverrides });
  const labels = ctxOverrides.labels ?? resolveCardLabels(IRRIGATION_CARD_I18N, lang);
  const onOpenMoreInfo = vi.fn<(entityId: string) => void>();
  const onOpenConfirm = vi.fn<(zoneId: string, action: IrrigationConfirmAction) => void>();
  const onCancelConfirm = vi.fn<() => void>();
  const onExecuteConfirm =
    vi.fn<(zone: IrrigationZonePayload, action: IrrigationConfirmAction) => void>();
  const onDismissError = vi.fn<(zoneId: string) => void>();

  const ctx: IrrigationZoneRenderContext = {
    data,
    lang,
    labels,
    serverNowMs: NOW_MS,
    busyAction: undefined,
    isConfirmingWater: false,
    isConfirmingReset: false,
    zoneActionError: null,
    t: (key: IrrigationCardI18nKey, params?: Readonly<Record<string, string | number>>) =>
      tCard(IRRIGATION_CARD_I18N, lang, key, params),
    onOpenMoreInfo,
    onOpenConfirm,
    onCancelConfirm,
    onExecuteConfirm,
    onDismissError,
    ...ctxOverrides,
  };

  const host = document.createElement("div");
  render(renderIrrigationZone(zone, ctx), host);
  const root = host.firstElementChild as HTMLElement;
  assert.ok(root);
  return {
    host,
    root,
    onOpenMoreInfo,
    onOpenConfirm,
    onCancelConfirm,
    onExecuteConfirm,
    onDismissError,
  };
}

describe("irrigation/render_zone metric chip narrowing and range safety", () => {
  test("renders non-finite, null, or unavailable metric values as bare em-dash without units or drift arrows", () => {
    const badValues: readonly unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      "1.85",
    ];
    for (const badVal of badValues) {
      const { root } = renderZone({
        ec: {
          value: badVal as number | null,
          min: 0.4,
          max: 3.2,
          unit: "mS/cm",
          status: "high",
          entity_id: "sensor.ec",
        },
        ph: {
          value: badVal as number | null,
          min: 5.4,
          max: 6.8,
          unit: "",
          status: "low",
          entity_id: "sensor.ph",
        },
        water_temp: {
          value: badVal as number | null,
          min: 16,
          max: 24,
          unit: "°C",
          status: "ok",
          entity_id: "sensor.wt",
        },
      });

      for (const kind of ["ec", "ph", "water_temp"] as const) {
        const chip = root.querySelector<HTMLButtonElement>(`[data-chip="${kind}"]`);
        assert.ok(chip);
        assert.equal(chip.querySelector(".irr-chip-val")?.textContent?.trim(), "—");
        assert.equal(chip.classList.contains("is-unavailable"), true);
        assert.equal(chip.classList.contains("is-drift"), false);
        assert.equal(chip.querySelector(".irr-chip-arrow"), null);
        assert.equal(chip.querySelector(".irr-chip-range"), null);
        assert.ok(chip.getAttribute("aria-label")?.includes("Unavailable"));
        assert.equal(chip.getAttribute("aria-label")?.includes("— mS/cm"), false);
        assert.equal(chip.getAttribute("aria-label")?.includes("— °C"), false);
      }
    }

    // status: "unavailable" overrides even a finite numeric reading
    const { root: flagged } = renderZone({
      ec: {
        value: 1.9,
        min: 0.4,
        max: 3.2,
        unit: "mS/cm",
        status: "unavailable",
        entity_id: "sensor.ec",
      },
      ph: null,
      water_temp: null,
    });
    const flaggedEc = flagged.querySelector<HTMLButtonElement>('[data-chip="ec"]');
    assert.equal(flaggedEc?.querySelector(".irr-chip-val")?.textContent?.trim(), "—");
    assert.equal(flaggedEc?.classList.contains("is-unavailable"), true);
  });

  test("handles low/high drift, non-finite ranges, trimmed entity IDs, and unbacked disabled chips", () => {
    const { root, onOpenMoreInfo } = renderZone({
      ec: {
        value: 0.2,
        min: 0.4,
        max: 3.2,
        unit: "  mS/cm  ",
        status: "low",
        entity_id: "  sensor.ec_trimmed  ",
      },
      ph: {
        value: 6.1,
        min: Number.NaN,
        max: Number.POSITIVE_INFINITY,
        unit: "   ",
        status: "ok",
        entity_id: "   ",
      },
      water_temp: {
        value: 26.2,
        min: Number.NaN,
        max: 24.0,
        unit: "°C",
        status: "high",
        entity_id: null,
      },
    });

    const ecChip = root.querySelector<HTMLButtonElement>('[data-chip="ec"]')!;
    assert.equal(ecChip.disabled, false);
    assert.equal(ecChip.classList.contains("is-drift"), true);
    assert.equal(ecChip.querySelector(".irr-chip-arrow")?.textContent, "↓");
    assert.equal(ecChip.querySelector(".irr-chip-arrow")?.getAttribute("aria-hidden"), "true");
    assert.equal(ecChip.querySelector(".irr-chip-range")?.textContent, "(0.40–3.20)");
    assert.equal(ecChip.querySelector("ha-icon")?.getAttribute("icon"), "mdi:alert-outline");
    assert.equal(ecChip.getAttribute("title"), "Safe range 0.40–3.20 mS/cm · below range");
    assert.equal(
      ecChip.getAttribute("aria-label"),
      "EC 0.20 mS/cm (0.40–3.20) (Coco Drip Zone, Safe range 0.40–3.20 mS/cm · below range)",
    );
    ecChip.click();
    assert.deepEqual(onOpenMoreInfo.mock.calls, [["sensor.ec_trimmed"]]);

    // Unbacked chip with non-finite bounds omits empty title="" and drill icon and ignores synthetic clicks
    const phChip = root.querySelector<HTMLButtonElement>('[data-chip="ph"]')!;
    assert.equal(phChip.disabled, true);
    assert.equal(phChip.getAttribute("title"), null);
    assert.equal(phChip.querySelector(".irr-drill-icon"), null);
    assert.equal(phChip.getAttribute("aria-label"), "pH 6.10 (Coco Drip Zone)");
    phChip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    assert.equal(onOpenMoreInfo.mock.calls.length, 1);

    // Drift with non-finite range omits broken "(—–24.0)" span and stray leading separator
    const wtChip = root.querySelector<HTMLButtonElement>('[data-chip="water_temp"]')!;
    assert.equal(wtChip.disabled, true);
    assert.equal(wtChip.classList.contains("is-drift"), true);
    assert.equal(wtChip.querySelector(".irr-chip-arrow")?.textContent, "↑");
    assert.equal(wtChip.querySelector(".irr-chip-range"), null);
    assert.equal(wtChip.getAttribute("title"), "above range");
    assert.equal(wtChip.getAttribute("aria-label"), "Water 26.2 °C (Coco Drip Zone, above range)");

    // Non-finite range with empty zone name/id omits empty parentheses cleanly
    const { root: bare } = renderZone({
      zone_id: "   ",
      name: "   ",
      ec: {
        value: 1.5,
        min: Number.NaN,
        max: Number.NaN,
        unit: "mS/cm",
        status: "ok",
        entity_id: null,
      },
      ph: null,
      water_temp: null,
    });
    assert.equal(
      bare.querySelector('[data-chip="ec"]')?.getAttribute("aria-label"),
      "EC 1.50 mS/cm",
    );
  });
});

describe("irrigation/render_zone budget, pulse, and cycle numeric guards", () => {
  test("clamps non-finite and out-of-range daily_budget_pct, daily_runtime_s, and daily_max_s cleanly", () => {
    const invalidPctCases: readonly [number, string, boolean][] = [
      [Number.NaN, "width:0.0%", false],
      [Number.POSITIVE_INFINITY, "width:0.0%", false],
      [Number.NEGATIVE_INFINITY, "width:0.0%", false],
      [-25, "width:0.0%", false],
      [-0, "width:0.0%", false],
      [0, "width:0.0%", false],
      [42.56, "width:42.6%", true],
      [150, "width:100.0%", true],
    ];
    for (const [pct, expectedStyle, hasUsage] of invalidPctCases) {
      const { root } = renderZone({ daily_budget_pct: pct });
      const fill = root.querySelector<HTMLElement>(".irr-budget-fill")!;
      assert.equal(fill.getAttribute("style"), expectedStyle);
      assert.equal(fill.classList.contains("has-usage"), hasUsage);
    }

    // Non-finite and negative daily_runtime_s / daily_max_s never leak NaN, Infinity, or negatives into tooltip
    const { root: badBudget } = renderZone({
      daily_runtime_s: Number.NaN,
      daily_max_s: -120,
      daily_budget_pct: Number.NaN,
      entities: { status: "sensor.st", daily_runtime: "   " },
    });
    const budgetBtn = badBudget.querySelector<HTMLButtonElement>(".irr-budget-btn")!;
    assert.equal(budgetBtn.disabled, true);
    assert.equal(budgetBtn.querySelector(".irr-drill-icon"), null);
    assert.equal(
      budgetBtn.getAttribute("title"),
      "Daily watering runtime used vs. safety cap (0 s / 0 s).",
    );
    assert.equal(budgetBtn.getAttribute("aria-label"), "Today: 0 s / 0 s (Coco Drip Zone)");
    assert.equal(budgetBtn.querySelector(".irr-budget-fill")?.classList.contains("is-error"), true);
    // Decorative bar inside <button> stays aria-hidden="true" without role="progressbar"
    const bar = budgetBtn.querySelector<HTMLElement>(".irr-budget-bar")!;
    assert.equal(bar.getAttribute("aria-hidden"), "true");
    assert.equal(bar.getAttribute("role"), null);

    const { root: infBudget } = renderZone({
      daily_runtime_s: Number.POSITIVE_INFINITY,
      daily_max_s: Number.NaN,
      daily_budget_pct: 85,
    });
    assert.equal(
      infBudget.querySelector(".irr-budget-btn")?.getAttribute("title"),
      "Daily watering runtime used vs. safety cap (0 s / 0 s).",
    );
    assert.equal(infBudget.querySelector(".irr-budget-fill")?.classList.contains("is-error"), true);
  });

  test("guards pulse_seconds and standby/curing/cap reasons in water_now confirmation prompts", () => {
    // Non-finite or negative pulse_seconds with 0 effective_pulse_seconds never emits NaN or negative seconds
    for (const badPulse of [Number.NaN, Number.POSITIVE_INFINITY, -15, 0]) {
      const { root } = renderZone(
        { pulse_seconds: badPulse, effective_pulse_seconds: 0, can_water_now: true },
        { isConfirmingWater: true },
      );
      const text = root.querySelector('[data-confirm-water="zone_1"]')?.textContent ?? "";
      assert.ok(
        text.includes("0 s"),
        `expected sanitized 0 s for ${String(badPulse)}, got "${text}"`,
      );
      assert.equal(text.includes("NaN"), false);
      assert.equal(text.includes("Infinity"), false);
      assert.equal(text.includes("-15"), false);
    }

    // Sub-second configured pulse rounds up to at least 1 s when fallback is used
    const { root: subSec } = renderZone(
      { pulse_seconds: 0.4, effective_pulse_seconds: 0, can_water_now: true },
      { isConfirmingWater: true },
    );
    assert.ok(subSec.querySelector('[data-confirm-water="zone_1"]')?.textContent?.includes("1 s"));

    // Infinite pulse_seconds must not falsely trigger budget-capped wording when effective pulse is valid
    const { root: infCfg } = renderZone(
      {
        pulse_seconds: Number.POSITIVE_INFINITY,
        effective_pulse_seconds: 12,
        pulse_cap_reason: null,
      },
      { isConfirmingWater: true },
    );
    const infText = infCfg.querySelector('[data-confirm-water="zone_1"]')?.textContent ?? "";
    assert.ok(infText.includes("Start a single bounded 12 s pulse"));

    // Explicit pulse_cap_reason: "budget" shows capped wording even if rounded seconds match
    const { root: explicitBudgetCap } = renderZone(
      { pulse_seconds: 10.4, effective_pulse_seconds: 9.6, pulse_cap_reason: "budget" },
      { isConfirmingWater: true },
    );
    assert.ok(
      explicitBudgetCap
        .querySelector('[data-confirm-water="zone_1"]')
        ?.textContent?.includes("capped by remaining daily budget"),
    );

    // Curing phase with blank phase_label falls back to phase key; standby mode uses localized Standby label
    const { root: curingNoLabel } = renderZone(
      { can_water_now: true },
      { isConfirmingWater: true },
      { phase: "curing", phase_label: "   " },
    );
    assert.ok(
      curingNoLabel
        .querySelector('[data-confirm-water="zone_1"]')
        ?.textContent?.includes("Growbox is in curing."),
    );

    const { root: standbyMode } = renderZone(
      { can_water_now: true },
      { isConfirmingWater: true },
      { phase: "early_veg", operating_mode: "standby" },
    );
    assert.ok(
      standbyMode
        .querySelector('[data-confirm-water="zone_1"]')
        ?.textContent?.includes("Growbox is in Standby."),
    );
  });

  test("sanitizes non-finite, negative, and fractional pulses_in_cycle counts across pulse/soak states", () => {
    for (const badCount of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      0,
    ]) {
      const { root: pulsing } = renderZone({
        status: "pulsing",
        is_pulsing: true,
        pulses_in_cycle: badCount,
      });
      assert.equal(
        pulsing.querySelector('[data-cycle-pulse="zone_1"]')?.textContent?.trim(),
        "· Pulse #1",
      );

      const { root: soaking } = renderZone({
        status: "soaking",
        is_soaking: true,
        pulses_in_cycle: badCount,
      });
      assert.equal(soaking.querySelector('[data-cycle-pulse="zone_1"]'), null);
    }

    const { root: fracPulse } = renderZone({
      status: "pulsing",
      is_pulsing: true,
      pulses_in_cycle: 2.9,
    });
    assert.equal(
      fracPulse.querySelector('[data-cycle-pulse="zone_1"]')?.textContent?.trim(),
      "· Pulse #3",
    );

    const { root: fracSoak } = renderZone({
      status: "soaking",
      is_soaking: true,
      pulses_in_cycle: 2.8,
    });
    assert.equal(
      fracSoak.querySelector('[data-cycle-pulse="zone_1"]')?.textContent?.trim(),
      "· Pulse #2",
    );

    // Manual pulse never shows an automatic cycle pulse counter
    const { root: manual } = renderZone({
      status: "manual_pulse",
      is_pulsing: true,
      pulses_in_cycle: 3,
    });
    assert.equal(manual.querySelector('[data-cycle-pulse="zone_1"]'), null);
  });
});

describe("irrigation/render_zone P0 safety honesty and fail-closed controls", () => {
  test("fails closed on Water now button and confirm bar when any P0 safety fault or missing entity is present", () => {
    const blockedCases: readonly [
      Partial<IrrigationZonePayload>,
      Partial<IrrigationOverviewPayload>,
    ][] = [
      [{ can_water_now: true, leak_detected: true }, {}],
      [{ can_water_now: true, leak_sensor_unavailable: true }, {}],
      [{ can_water_now: true, status: "leak_sensor_unavailable" }, {}],
      [{ can_water_now: true, is_locked: true }, {}],
      [{ can_water_now: true, is_locked: false, status: "  locked_pulse_watchdog  " }, {}],
      [{ can_water_now: true, reservoir_empty: true }, {}],
      [{ can_water_now: true, actuator_unavailable: true }, {}],
      [{ can_water_now: true, actuator_excluded: true }, {}],
      [{ can_water_now: true }, { operating_mode: "advisor" }],
      [
        {
          can_water_now: true,
          entities: { status: "sensor.st", water_now: "   " },
        },
        {},
      ],
    ];

    for (const [zoneOverrides, payloadOverrides] of blockedCases) {
      const { root, onOpenConfirm } = renderZone(
        zoneOverrides,
        { isConfirmingWater: true },
        payloadOverrides,
      );
      const waterBtn = root.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]')!;
      assert.equal(waterBtn.disabled, true);
      assert.equal(waterBtn.getAttribute("aria-expanded"), "false");
      assert.equal(waterBtn.getAttribute("aria-controls"), null);
      assert.equal(root.querySelector('[data-confirm-water="zone_1"]'), null);
      waterBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      assert.equal(onOpenConfirm.mock.calls.length, 0);
    }

    // Active P0 floor leak surfaces a role="alert" hint even in advisor mode or with actuator/sensor faults
    const { root: leakInAdvisor } = renderZone(
      {
        can_water_now: true,
        leak_detected: true,
        leak_sensor_unavailable: true,
        actuator_unavailable: true,
      },
      {},
      { operating_mode: "advisor" },
    );
    const leakHint = leakInAdvisor.querySelector<HTMLElement>('[data-disabled-hint="zone_1"]');
    assert.ok(leakHint);
    assert.equal(leakHint.getAttribute("role"), "alert");
    assert.ok(leakHint.textContent?.includes("Active water leak detected"));

    // Status-only leak_sensor_unavailable (boolean false) keeps its diagnostic status and per-zone hint
    const { root: statusLeakOff } = renderZone({
      status: "leak_sensor_unavailable",
      status_label: "Paused (Leak sensor offline)",
      leak_sensor_unavailable: false,
      can_water_now: false,
    });
    assert.equal(
      statusLeakOff.querySelector(".irr-state-label")?.textContent?.trim(),
      "Paused (Leak sensor offline)",
    );
    assert.ok(
      statusLeakOff
        .querySelector('[data-disabled-hint="zone_1"]')
        ?.textContent?.includes("Leak sensor unavailable"),
    );
  });

  test("enforces status-derived lockouts, P0 reset guards, active fault hints, and reason fallbacks", () => {
    // Status-derived locked_* renders lockout banner even if is_locked boolean lags as false
    const { root: statusLocked } = renderZone({
      is_locked: false,
      status: "  locked_daily_cap  ",
      status_label: "Locked (daily cap)",
      lockout_reason: "   ",
      can_reset_lockout: true,
      can_water_now: false,
    });
    const banner = statusLocked.querySelector('[data-lockout-banner="zone_1"]');
    assert.ok(banner);
    assert.equal(banner.getAttribute("role"), "alert");
    assert.ok(banner.textContent?.includes("Locked (daily cap)"));
    assert.equal(statusLocked.querySelector(".irr-state-label")?.textContent?.trim(), "Locked");

    // Blank lockout_reason and blank status_label fall back to normalized status string
    const { root: rawFallback } = renderZone({
      is_locked: true,
      status: "locked_pulse_watchdog",
      status_label: "   ",
      lockout_reason: "",
      can_reset_lockout: false,
    });
    assert.ok(
      rawFallback
        .querySelector('[data-lockout-banner="zone_1"]')
        ?.textContent?.includes("locked_pulse_watchdog"),
    );

    // Live P0 leak during locked_empty_reservoir prioritizes leak hint and blocks reset button + confirm bar
    const { root: leakOverridesReservoir } = renderZone(
      {
        is_locked: true,
        status: "locked_empty_reservoir",
        leak_detected: true,
        reservoir_empty: true,
        can_reset_lockout: true,
      },
      { isConfirmingReset: true },
    );
    assert.ok(
      leakOverridesReservoir
        .querySelector('[data-lockout-active-hint="zone_1"]')
        ?.textContent?.includes("Leak sensor still wet"),
    );
    assert.equal(leakOverridesReservoir.querySelector('[data-reset-lockout="zone_1"]'), null);
    assert.equal(leakOverridesReservoir.querySelector('[data-confirm-reset="zone_1"]'), null);

    // locked_empty_reservoir with reservoir_empty (and no live leak) shows reservoir hint and blocks reset
    const { root: emptyReservoir } = renderZone(
      {
        is_locked: true,
        status: "locked_empty_reservoir",
        reservoir_empty: true,
        can_reset_lockout: true,
      },
      { isConfirmingReset: true },
    );
    assert.ok(
      emptyReservoir
        .querySelector('[data-lockout-active-hint="zone_1"]')
        ?.textContent?.includes("Reservoir still empty"),
    );
    assert.equal(emptyReservoir.querySelector('[data-reset-lockout="zone_1"]'), null);

    // locked_leak with offline leak sensor shows leak-unavailable hint rather than "still wet"
    const { root: offlineLeakLock } = renderZone(
      {
        is_locked: true,
        status: "locked_leak",
        leak_detected: false,
        leak_sensor_unavailable: true,
        can_reset_lockout: true,
      },
      { isConfirmingReset: true },
    );
    assert.ok(
      offlineLeakLock
        .querySelector('[data-lockout-active-hint="zone_1"]')
        ?.textContent?.includes("Leak sensor unavailable"),
    );
    assert.equal(offlineLeakLock.querySelector('[data-reset-lockout="zone_1"]'), null);

    // Backend lockout_condition_active without leak_detected or leak_sensor_unavailable falls back to leak hint
    const { root: backendActive } = renderZone({
      is_locked: true,
      status: "locked_leak",
      lockout_condition_active: true,
      leak_detected: false,
      leak_sensor_unavailable: false,
      can_reset_lockout: true,
    });
    assert.ok(
      backendActive
        .querySelector('[data-lockout-active-hint="zone_1"]')
        ?.textContent?.includes("Leak sensor still wet"),
    );
    assert.equal(backendActive.querySelector('[data-reset-lockout="zone_1"]'), null);

    // Missing reset_lockout entity hides reset button and confirm bar even if can_reset_lockout is true
    const { root: noResetEid } = renderZone(
      {
        is_locked: true,
        status: "locked_daily_cap",
        can_reset_lockout: true,
        entities: { status: "sensor.st", reset_lockout: "   " },
      },
      { isConfirmingReset: true },
    );
    assert.equal(noResetEid.querySelector('[data-reset-lockout="zone_1"]'), null);
    assert.equal(noResetEid.querySelector('[data-confirm-reset="zone_1"]'), null);
  });

  test("suppresses spurious interval Due soon forecast when serverNowMs is non-finite", () => {
    const { root } = renderZone(
      {
        mode: "interval",
        next_interval_at_iso: "2026-12-19T18:00:00Z",
      },
      { serverNowMs: Number.NaN },
      { operating_mode: "autopilot" },
    );
    assert.equal(root.querySelector('[data-next-interval="zone_1"]'), null);
  });
});

describe("irrigation/render_zone HTML5, WAI-ARIA, VWC gauge, and $-safe interpolation", () => {
  test("wires aria-busy, aria-controls, whitespace-safe IDREFs, and action callbacks on confirm bars", () => {
    // Open water confirm bar with whitespace in zone_id -> single-token IDREFs resolve via getElementById
    const waterOpen = renderZone(
      { zone_id: "zone 1\tA", name: "Bed A", can_water_now: true },
      { isConfirmingWater: true, busyAction: "water_now" },
    );
    const waterBtn = waterOpen.root.querySelector<HTMLButtonElement>(
      '[data-water-now="zone 1\tA"]',
    )!;
    const waterBar = waterOpen.root.querySelector<HTMLElement>('[data-confirm-water="zone 1\tA"]')!;
    const waterYes = waterOpen.root.querySelector<HTMLButtonElement>(
      '[data-confirm-water-yes="zone 1\tA"]',
    )!;
    const waterCancel = waterOpen.root.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!;

    assert.equal(waterBtn.getAttribute("aria-busy"), "true");
    assert.equal(waterBtn.getAttribute("aria-expanded"), "true");
    assert.equal(waterBtn.getAttribute("aria-controls"), waterBar.id);
    assert.equal(/\s/.test(waterBar.id), false);
    const labelledBy = waterBar.getAttribute("aria-labelledby")!;
    assert.equal(/\s/.test(labelledBy), false);
    assert.ok(waterOpen.host.querySelector(`#${CSS.escape(labelledBy)}`));
    assert.equal(waterYes.getAttribute("aria-busy"), "true");
    assert.equal(waterYes.disabled, true);
    assert.equal(waterCancel.disabled, true);
    assert.equal(waterYes.textContent?.trim(), "Starting…");

    // Idle reset confirm bar + busy reset state + callbacks
    const resetIdle = renderZone(
      {
        zone_id: "   ",
        name: "   ",
        is_locked: true,
        status: "locked_daily_cap",
        can_reset_lockout: true,
      },
      { isConfirmingReset: true, zoneActionError: "Reset failed" },
    );
    const resetTrigger = resetIdle.root.querySelector<HTMLButtonElement>("[data-reset-lockout]")!;
    const resetBar = resetIdle.root.querySelector<HTMLElement>("[data-confirm-reset]")!;
    const resetYes = resetIdle.root.querySelector<HTMLButtonElement>("[data-confirm-reset-yes]")!;
    const resetCancel = resetIdle.root.querySelector<HTMLButtonElement>("[data-confirm-cancel]")!;
    const dismissBtn = resetIdle.root.querySelector<HTMLButtonElement>(".kc-alert-dismiss")!;

    assert.equal(resetBar.id, "irr-confirm-reset-zone");
    assert.equal(resetTrigger.getAttribute("aria-controls"), "irr-confirm-reset-zone");
    assert.equal(resetTrigger.getAttribute("aria-label"), "Reset lockout");
    assert.equal(resetTrigger.getAttribute("aria-busy"), null);
    assert.equal(resetYes.getAttribute("aria-busy"), null);
    assert.equal(resetYes.textContent?.trim(), "Reset");

    resetTrigger.click();
    resetCancel.click();
    resetYes.click();
    dismissBtn.click();
    assert.deepEqual(resetIdle.onOpenConfirm.mock.calls, [["   ", "reset_lockout"]]);
    assert.equal(resetIdle.onCancelConfirm.mock.calls.length, 1);
    assert.equal(resetIdle.onExecuteConfirm.mock.calls.length, 1);
    assert.equal(resetIdle.onExecuteConfirm.mock.calls[0][1], "reset_lockout");
    assert.deepEqual(resetIdle.onDismissError.mock.calls, [["   "]]);

    const resetBusy = renderZone(
      { is_locked: true, status: "locked_daily_cap", can_reset_lockout: true },
      { isConfirmingReset: true, busyAction: "reset_lockout" },
    );
    assert.equal(
      resetBusy.root.querySelector('[data-reset-lockout="zone_1"]')?.getAttribute("aria-busy"),
      "true",
    );
    assert.equal(
      resetBusy.root.querySelector('[data-confirm-reset-yes="zone_1"]')?.getAttribute("aria-busy"),
      "true",
    );
    assert.equal(
      resetBusy.root.querySelector('[data-confirm-reset-yes="zone_1"]')?.textContent?.trim(),
      "Resetting…",
    );
  });

  test("preserves HTML5 validity, decorative icon hiding, non-empty titles, and Label-in-Name across edge states", () => {
    // Pulsing zone with no deadline and no actuator entity: disabled running button without aria-expanded
    const noActuatorPulse = renderZone({
      zone_id: "z_run",
      name: "Run Bed",
      status: "pulsing",
      is_pulsing: true,
      pulse_ends_at_iso: null,
      entities: { status: "   ", actuator: "   ", soil_moisture: "   ", daily_runtime: "   " },
    });
    const runBtn = noActuatorPulse.root.querySelector<HTMLButtonElement>(
      '[data-water-now="z_run"]',
    )!;
    assert.equal(runBtn.disabled, true);
    assert.equal(runBtn.getAttribute("aria-expanded"), null);
    assert.equal(runBtn.getAttribute("aria-controls"), null);
    assert.equal(runBtn.getAttribute("title"), "Watering…");
    assert.equal(runBtn.getAttribute("aria-label"), "Watering… (Run Bed)");
    assert.equal(runBtn.querySelector(".irr-drill-icon"), null);
    runBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    assert.equal(noActuatorPulse.onOpenMoreInfo.mock.calls.length, 0);

    // Blank zone name, blank substrate/mode, blank advisor note, unbacked ident button -> no empty title=""
    const blankMeta = renderZone({
      zone_id: "   ",
      name: "   ",
      substrate_label: "   ",
      mode_label: "   ",
      status_label: "   ",
      status: "idle",
      advisor_recommendation: "   ",
      last_watered_iso: "2026-12-18T20:14:40Z",
      entities: { status: null, water_now: "button.w", soil_moisture: null, daily_runtime: null },
    });
    const identBtn = blankMeta.root.querySelector<HTMLButtonElement>("[data-zone-ident]")!;
    assert.equal(identBtn.disabled, true);
    assert.equal(identBtn.getAttribute("title"), null);
    assert.equal(identBtn.querySelector(".irr-zone-sub"), null);
    assert.equal(blankMeta.root.querySelector("[data-advisor-note]"), null);
    assert.equal(blankMeta.root.querySelector(".irr-state-label")?.textContent?.trim(), "idle");
    assert.ok(blankMeta.root.textContent?.includes("Just watered"));
    assert.equal(
      blankMeta.root.querySelector("[data-water-now]")?.getAttribute("aria-label"),
      "Water now",
    );

    // Backed ident button with blank zone name still gets "Open details" title cleanly
    const backedBlank = renderZone({
      zone_id: "   ",
      name: "   ",
      entities: { status: "sensor.st", water_now: "button.w" },
    });
    assert.equal(
      backedBlank.root.querySelector("[data-zone-ident]")?.getAttribute("title"),
      "Open details",
    );

    // Global HTML5 & ARIA structural assertions on a fully populated zone
    const rich = renderZone(
      {
        status: "dark_window_blocked",
        status_label: "Waiting for daytime window",
        is_locked: false,
        can_water_now: true,
        advisor_recommendation: "Check substrate",
      },
      { isConfirmingWater: true, zoneActionError: "Transient error" },
    );
    for (const btn of rich.root.querySelectorAll("button")) {
      assert.equal(btn.querySelector("div"), null, "no <div> inside <button>");
      assert.equal(btn.querySelector("kc-tooltip"), null, "no <kc-tooltip> inside <button>");
      const titleAttr = btn.getAttribute("title");
      assert.notEqual(titleAttr, "", "no empty title='' attribute");
    }
    for (const icon of rich.root.querySelectorAll("ha-icon")) {
      assert.equal(icon.getAttribute("aria-hidden"), "true");
    }
  });

  test("handles VWC gauge edge bounds, non-finite VWC readings, and $-pattern zone names safely", () => {
    // Invalid target band omits VWC block cleanly
    const invalidBand = renderZone({
      has_vwc_sensor: true,
      target_vwc_band: [70, 30] as NumberBand,
    });
    assert.equal(invalidBand.root.querySelector('[data-vwc-zone="zone_1"]'), null);

    // Full [0, 100] band omits both dry and wet outer zones; wet reading sets wet pill
    const fullBand = renderZone({
      has_vwc_sensor: true,
      vwc_pct: 50,
      target_vwc_band: [0, 100],
    });
    assert.equal(fullBand.root.querySelector(".irr-gauge-zone.is-dry"), null);
    assert.equal(fullBand.root.querySelector(".irr-gauge-zone.is-wet"), null);

    // Wet and dry readings + NaN VWC reading (renders "—" without throwing)
    const wetZone = renderZone({ has_vwc_sensor: true, vwc_pct: 82, target_vwc_band: [35, 62] });
    assert.ok(wetZone.root.querySelector(".irr-gauge-needle.is-wet"));
    const nanVwc = renderZone({
      has_vwc_sensor: true,
      vwc_pct: Number.NaN,
      vwc_unavailable: false,
      target_vwc_band: [35, 62],
    });
    assert.equal(nanVwc.root.querySelector(".irr-vwc-val")?.textContent?.trim(), "—");
    assert.ok(nanVwc.root.querySelector(".irr-gauge.is-unavailable"));

    // Special replacement tokens (`$&`, `$$`, `$1`, `{seconds}`) in zone name interpolate literally via tCard
    const trickyName = "Kraut $& $$ $1 {seconds}";
    const trickyWater = renderZone(
      { name: trickyName, pulse_seconds: 15, effective_pulse_seconds: 15, can_water_now: true },
      { isConfirmingWater: true },
    );
    assert.ok(
      trickyWater.root
        .querySelector('[data-confirm-water="zone_1"]')
        ?.textContent?.includes(`15 s pulse in ${trickyName}?`),
    );
    assert.ok(
      trickyWater.root
        .querySelector(".irr-gauge")
        ?.getAttribute("aria-label")
        ?.startsWith(`${trickyName} moisture`),
    );
    assert.ok(
      trickyWater.root
        .querySelector('[data-chip="ec"]')
        ?.getAttribute("aria-label")
        ?.includes(`(${trickyName},`),
    );

    const trickyReset = renderZone(
      {
        name: trickyName,
        is_locked: true,
        status: "locked_daily_cap",
        can_reset_lockout: true,
      },
      { isConfirmingReset: true },
    );
    assert.ok(
      trickyReset.root
        .querySelector('[data-confirm-reset="zone_1"]')
        ?.textContent?.includes(`Reset safety lockout for ${trickyName}?`),
    );
  });
});
