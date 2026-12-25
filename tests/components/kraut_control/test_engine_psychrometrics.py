"""Deterministic tests for psychrometrics, stomatal leaf-VPD, and ventilation physics."""

from __future__ import annotations

import math
import sys

import pytest

from custom_components.kraut_control.engine import (
    ZoneKind,
    absolute_humidity_g_m3,
    carbon_filter_wear_multiplier,
    compute_psychrometrics,
    evaluate_ventilation_feasibility,
    saturation_vapor_pressure_kpa,
)
from custom_components.kraut_control.engine.psychrometrics import (
    actual_vapor_pressure_kpa,
    air_vpd_kpa,
    clamp_rh_pct,
    dew_point_c,
    does_intake_worsen_dryness,
    effective_leaf_temperature_c,
    estimate_rh_at_temperature_pct,
    leaf_vpd_kpa,
    rh_pct_for_leaf_vpd,
    would_dehumidifier_breach_temp_ceiling,
)


@pytest.mark.parametrize(
    ("temp_c", "rh_pct"),
    [
        (18.0, 58.0),
        (20.0, 45.0),
        (25.0, 60.0),
        (29.5, 72.0),
        (5.0, 85.0),
    ],
)
def test_dew_point_vapor_pressure_roundtrip_identity(temp_c: float, rh_pct: float) -> None:
    """Saturation pressure at the dew point must equal actual ambient vapor pressure."""
    t_dew = dew_point_c(temp_c, rh_pct)
    assert t_dew <= temp_c
    assert saturation_vapor_pressure_kpa(t_dew) == pytest.approx(
        actual_vapor_pressure_kpa(temp_c, rh_pct),
        rel=1e-9,
    )


def test_standard_grow_canopy_psychrometrics_and_condensation_flag() -> None:
    """Verify reference values at 25 °C / 60% RH and condensation detection near dew point."""
    metrics = compute_psychrometrics(25.0, 60.0, leaf_temp_c=23.5)
    assert metrics.saturation_vapor_pressure_air_kpa == pytest.approx(3.169, abs=0.01)
    assert metrics.air_vpd_kpa == pytest.approx(1.268, abs=0.01)
    assert metrics.leaf_vpd_kpa == pytest.approx(0.994, abs=0.01)
    assert metrics.absolute_humidity_g_m3 == pytest.approx(13.82, abs=0.05)
    assert metrics.condensation_risk is False

    # Sub-dewpoint cold leaf triggers condensation risk and clamps Leaf VPD to 0.0 kPa
    wet_leaf = compute_psychrometrics(22.0, 88.0, leaf_temp_c=19.0, min_dew_point_spread_c=2.5)
    assert wet_leaf.leaf_vpd_kpa == 0.0
    assert wet_leaf.condensation_risk is True
    assert leaf_vpd_kpa(22.0, 95.0, 18.0) == 0.0
    assert air_vpd_kpa(22.0, 105.0) == 0.0


def test_day_vs_night_stomatal_leaf_temperature_and_ir_clamping() -> None:
    """Prevent nighttime Leaf-VPD underestimation and clamp misaimed IR leaf probes."""
    # Day steady state (-1.5 °C) vs. Night steady state (0.0 °C, stomata closed)
    assert effective_leaf_temperature_c(25.0, is_lights_on=True) == pytest.approx(23.5)
    assert effective_leaf_temperature_c(20.0, is_lights_on=False) == pytest.approx(20.0)

    # Halfway through 15-minute stomatal transition after lights-off (-1.5 -> 0.0 °C)
    mid_ramp_dark = effective_leaf_temperature_c(
        20.0,
        is_lights_on=False,
        minutes_since_light_transition=7.5,
        stomatal_ramp_minutes=15.0,
    )
    assert mid_ramp_dark == pytest.approx(19.25)

    # Completed ramp and zero-duration ramp jump directly to target offset
    assert effective_leaf_temperature_c(
        25.0,
        is_lights_on=True,
        minutes_since_light_transition=20.0,
        stomatal_ramp_minutes=15.0,
    ) == pytest.approx(23.5)
    assert effective_leaf_temperature_c(
        25.0,
        is_lights_on=True,
        minutes_since_light_transition=3.0,
        stomatal_ramp_minutes=0.0,
    ) == pytest.approx(23.5)

    # IR probe pointing at hot LED driver (39 °C in 24 °C air) is clamped to +5 °C
    assert effective_leaf_temperature_c(
        24.0,
        is_lights_on=True,
        ir_leaf_temp_c=39.0,
        ir_clamp_delta_c=5.0,
    ) == pytest.approx(29.0)
    # NaN IR probe falls back cleanly to stomatal offset model
    assert effective_leaf_temperature_c(
        24.0,
        is_lights_on=True,
        ir_leaf_temp_c=math.nan,
    ) == pytest.approx(22.5)


def test_pre_lights_off_cooling_rh_spike_prediction() -> None:
    """Cooling constant-moisture tent air from 25 °C / 55% RH to 19 °C spikes RH ~77.7%."""
    ah_before = absolute_humidity_g_m3(25.0, 55.0)
    predicted_rh = estimate_rh_at_temperature_pct(25.0, 55.0, 19.0)
    assert predicted_rh == pytest.approx(77.71, abs=0.1)
    assert absolute_humidity_g_m3(19.0, predicted_rh) == pytest.approx(ah_before, rel=1e-3)
    # Extreme drop below dew point clamps cleanly at 100% RH
    assert estimate_rh_at_temperature_pct(25.0, 80.0, 10.0) == 100.0


def test_ventilation_feasibility_muggy_summer_and_anti_windup_authority() -> None:
    """Outdoor air can be cooler in °C yet wetter in g/m³, blocking counterproductive purging."""
    # Outdoor: 22.5 °C @ 85% RH (~16.99 g/m³) vs. Lung Room: 24.5 °C @ 58% RH (~13.02 g/m³)
    summer_check = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=22.5,
        source_rh_pct=85.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.5,
        target_rh_pct=58.0,
    )
    assert summer_check.can_cool_target is True
    assert summer_check.can_dehumidify_target is False
    assert summer_check.can_humidify_target is True
    assert summer_check.cooling_authority_exhausted is False

    # Tent already cooled down to within radiation floor of Lung Room -> freeze PI windup
    saturated = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.LUNG_ROOM,
        source_temp_c=23.0,
        source_rh_pct=50.0,
        target_zone=ZoneKind.GROWBOX,
        target_temp_c=23.8,
        target_rh_pct=49.5,
    )
    assert saturated.cooling_authority_exhausted is True
    assert saturated.drying_authority_exhausted is True


def test_dehumidifier_heat_trap_and_carbon_filter_humidity_wear() -> None:
    """Verify dehumidifier heat-trap detection during 60/60 drying and AKF wear curve."""
    # In a 19.2 °C drying tent (max 20.0 °C), starting an in-tent compressor dehumidifier overheats
    assert would_dehumidifier_breach_temp_ceiling(19.2, 20.0, estimated_temp_rise_c=1.5) is True
    assert would_dehumidifier_breach_temp_ceiling(17.8, 20.0, estimated_temp_rise_c=1.5) is False

    assert carbon_filter_wear_multiplier(55.0) == 1.0
    assert carbon_filter_wear_multiplier(60.0) == 1.0
    assert carbon_filter_wear_multiplier(70.0) == pytest.approx(2.0)
    assert carbon_filter_wear_multiplier(80.0) == pytest.approx(5.0)


def test_psychrometrics_non_finite_rh_clamps_safely() -> None:
    """Non-finite RH inputs must clamp safely without relying on NaN comparison order."""
    assert clamp_rh_pct(math.nan) == 1.0
    assert clamp_rh_pct(math.inf) == 100.0
    assert clamp_rh_pct(-math.inf) == 1.0


def test_does_intake_worsen_dryness_distinguishes_dry_vs_synergistic_intake() -> None:
    """Distinguish dry-air cooling conflicts from cool/moist basement cooling synergy."""
    # Warm & dry tent (27.5 C / 45% RH) with dry room (23.5 C / 32% RH) -> worsens dryness
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=27.5,
            tent_rh_pct=45.0,
            tent_leaf_temp_c=26.0,
            source_temp_c=23.5,
            source_rh_pct=32.0,
            vpd_active=True,
            target_vpd_high_kpa=1.0,
        )
        is True
    )
    # Cool, moist basement (20 C / 70% RH) lowers both canopy temp and Leaf VPD -> synergistic!
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=27.0,
            tent_rh_pct=55.0,
            tent_leaf_temp_c=25.5,
            source_temp_c=20.0,
            source_rh_pct=70.0,
            vpd_active=True,
            target_vpd_high_kpa=1.0,
        )
        is False
    )
    # Source air with >= tent absolute humidity never dries the tent
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=27.0,
            tent_rh_pct=40.0,
            tent_leaf_temp_c=25.5,
            source_temp_c=24.0,
            source_rh_pct=65.0,
            vpd_active=True,
            target_vpd_high_kpa=1.0,
        )
        is False
    )
    # Mixing brings Leaf VPD directly into target band -> no conflict
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=26.2,
            tent_rh_pct=58.0,
            tent_leaf_temp_c=24.7,
            source_temp_c=20.0,
            source_rh_pct=62.0,
            vpd_active=True,
            target_vpd_high_kpa=1.2,
        )
        is False
    )
    # Nighttime RH-only mode (vpd_active=False): dry room drops RH -> True
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=23.0,
            tent_rh_pct=50.0,
            tent_leaf_temp_c=23.0,
            source_temp_c=20.0,
            source_rh_pct=30.0,
            vpd_active=False,
        )
        is True
    )


def test_ventilation_feasibility_single_axis_partial_sensors() -> None:
    """Missing RH must not discard temperature feasibility."""
    # Hot attic (30 °C, RH missing) vs 25 °C tent -> temperature axis still rejects cooling
    hot_no_rh = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.LUNG_ROOM,
        source_temp_c=30.0,
        source_rh_pct=None,
        target_zone=ZoneKind.GROWBOX,
        target_temp_c=25.0,
        target_rh_pct=55.0,
    )
    assert hot_no_rh.temp_axis_known is True
    assert hot_no_rh.humidity_axis_known is False
    assert hot_no_rh.can_cool_target is False
    assert hot_no_rh.can_heat_target is True
    assert hot_no_rh.cooling_authority_exhausted is True
    assert hot_no_rh.can_dehumidify_target is False
    assert hot_no_rh.drying_authority_exhausted is True

    # Cool outdoor temp-only sensor (14 °C, RH None) vs 22 °C room -> KWL cooling works
    cool_outdoor = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=14.0,
        source_rh_pct=None,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=22.0,
        target_rh_pct=58.0,
    )
    assert cool_outdoor.temp_axis_known is True
    assert cool_outdoor.humidity_axis_known is False
    assert cool_outdoor.can_cool_target is True
    assert cool_outdoor.cooling_authority_exhausted is False
    assert cool_outdoor.can_dehumidify_target is False

    # Missing temperature -> both axes unknown & fail closed
    missing_temp = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.LUNG_ROOM,
        source_temp_c=None,
        source_rh_pct=50.0,
        target_zone=ZoneKind.GROWBOX,
        target_temp_c=25.0,
        target_rh_pct=55.0,
    )
    assert missing_temp.temp_axis_known is False
    assert missing_temp.humidity_axis_known is False
    assert missing_temp.can_cool_target is False
    assert missing_temp.can_dehumidify_target is False
    assert missing_temp.cooling_authority_exhausted is True
    assert missing_temp.drying_authority_exhausted is True


@pytest.mark.parametrize(
    "bad_temp", [-243.04, -244.0, -273.15, -999.0, math.nan, math.inf, -math.inf]
)
def test_magnus_and_ideal_gas_domain_singularities_return_nan(bad_temp: float) -> None:
    """Temperatures at/below the Magnus pole (-243.04 °C) or non-finite must never raise."""
    assert math.isnan(saturation_vapor_pressure_kpa(bad_temp))
    assert math.isnan(actual_vapor_pressure_kpa(bad_temp, 55.0))
    assert math.isnan(air_vpd_kpa(bad_temp, 55.0))
    assert math.isnan(leaf_vpd_kpa(bad_temp, 55.0, 22.0))
    assert math.isnan(leaf_vpd_kpa(22.0, 55.0, bad_temp))
    assert math.isnan(dew_point_c(bad_temp, 55.0))
    assert math.isnan(absolute_humidity_g_m3(bad_temp, 55.0))

    metrics = compute_psychrometrics(bad_temp, 55.0)
    assert math.isnan(metrics.saturation_vapor_pressure_air_kpa)
    assert math.isnan(metrics.air_vpd_kpa)
    assert math.isnan(metrics.leaf_vpd_kpa)
    assert math.isnan(metrics.dew_point_c)
    assert math.isnan(metrics.absolute_humidity_g_m3)

    # Broken outdoor sentinels (e.g. -273.15 °C or -999 °C) fail closed on both axes.
    feas = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=bad_temp,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=22.0,
        target_rh_pct=55.0,
    )
    assert feas.temp_axis_known is False
    assert feas.humidity_axis_known is False
    assert feas.can_cool_target is False
    assert feas.can_dehumidify_target is False
    assert feas.cooling_authority_exhausted is True
    assert feas.drying_authority_exhausted is True


def test_dew_point_saturated_exactness_and_extreme_finite_stability() -> None:
    """Dew point at 100% RH equals temperature exactly and never overflows at extreme floats."""
    for tenths in range(-400, 701, 7):
        temp_c = tenths / 10.0
        assert dew_point_c(temp_c, 100.0) == temp_c
        assert dew_point_c(temp_c, 105.0) == temp_c
        assert dew_point_c(temp_c, 50.0) <= temp_c

    near_pole = math.nextafter(-243.04, 0.0)
    for extreme_t in (near_pole, 1e20, sys.float_info.max):
        svp = saturation_vapor_pressure_kpa(extreme_t)
        assert math.isfinite(svp) and svp >= 0.0
        for rh in (1.0, 50.0, 100.0):
            td = dew_point_c(extreme_t, rh)
            assert math.isfinite(td)
            assert td <= extreme_t


def test_rh_inversions_handle_underflow_and_non_finite_inputs() -> None:
    """RH inversions guard SVP underflow (zero-division) and NaN without false humidifying."""
    # Below ~-237 °C Magnus SVP underflows to 0.0; cooling moist air there saturates to 100%.
    assert estimate_rh_at_temperature_pct(25.0, 50.0, -240.0) == 100.0
    # Zero moisture from a -240 °C parcel warmed to 25 °C clamps to minimum valid RH (1%).
    assert estimate_rh_at_temperature_pct(-240.0, 50.0, 25.0) == 1.0
    # Out-of-domain / NaN temperatures fail closed to minimum valid RH instead of raising.
    assert estimate_rh_at_temperature_pct(25.0, 50.0, -243.04) == 1.0
    assert estimate_rh_at_temperature_pct(math.nan, 50.0, 20.0) == 1.0

    # Normal leaf-VPD inversion round-trips to within 0.01 kPa (0.1% RH resolution).
    rh_for_target = rh_pct_for_leaf_vpd(25.0, 23.5, 1.0)
    assert leaf_vpd_kpa(25.0, rh_for_target, 23.5) == pytest.approx(1.0, abs=0.01)
    assert rh_pct_for_leaf_vpd(24.0, 24.0, 0.2, max_rh_pct=65.0) == 65.0

    # NaN target VPD or invalid temps must return mold-safe MIN_VALID_RH_PCT (never ~91% RH).
    assert rh_pct_for_leaf_vpd(25.0, 23.5, math.nan) == 1.0
    assert rh_pct_for_leaf_vpd(-243.04, 23.5, 1.0) == 1.0
    assert rh_pct_for_leaf_vpd(25.0, math.nan, 1.0) == 1.0
    # Underflowed air SVP (es_air == 0.0): warm leaf needs max RH (capped); cold leaf needs min RH.
    assert rh_pct_for_leaf_vpd(-240.0, 25.0, 1.0, max_rh_pct=65.0) == 65.0
    assert rh_pct_for_leaf_vpd(-240.0, -240.0, 1.0) == 1.0


def test_nan_guards_in_leaf_temp_psychrometrics_dehum_and_intake_helpers() -> None:
    """NaN helper arguments must not poison leaf temp, condensation risk, or safety guards."""
    # NaN / Inf stomatal ramp parameters fall back to target steady-state offset.
    assert effective_leaf_temperature_c(
        25.0,
        is_lights_on=True,
        minutes_since_light_transition=math.nan,
    ) == pytest.approx(23.5)
    assert effective_leaf_temperature_c(
        25.0,
        is_lights_on=True,
        minutes_since_light_transition=5.0,
        stomatal_ramp_minutes=math.nan,
    ) == pytest.approx(23.5)
    assert effective_leaf_temperature_c(
        25.0,
        is_lights_on=True,
        ir_leaf_temp_c=40.0,
        ir_clamp_delta_c=math.nan,
    ) == pytest.approx(30.0)

    # Invalid leaf_temp_c falls back to air_temp_c so condensation_risk never silently turns False.
    humid_nan_leaf = compute_psychrometrics(
        22.0, 92.0, leaf_temp_c=math.nan, min_dew_point_spread_c=2.5
    )
    assert humid_nan_leaf.leaf_temp_c == 22.0
    assert humid_nan_leaf.condensation_risk is True

    # NaN estimated_temp_rise_c uses default 1.5 °C rise instead of silently dropping to 0.0 °C.
    assert (
        would_dehumidifier_breach_temp_ceiling(19.2, 20.0, estimated_temp_rise_c=math.nan) is True
    )

    # Invalid telemetry in does_intake_worsen_dryness fails conservatively to True.
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=math.nan,
            tent_rh_pct=50.0,
            tent_leaf_temp_c=24.0,
            source_temp_c=20.0,
            source_rh_pct=40.0,
            vpd_active=False,
        )
        is True
    )
    # Out-of-range tent_rh_pct (> 100%) is clamped consistently before comparing to mix_rh,
    # and NaN mix_fraction falls back to default mixing instead of clamping to 0.05.
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=25.0,
            tent_rh_pct=105.0,
            tent_leaf_temp_c=25.0,
            source_temp_c=15.0,
            source_rh_pct=98.0,
            vpd_active=False,
            mix_fraction=math.nan,
        )
        is False
    )
