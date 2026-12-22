"""Deterministic tests for psychrometrics, stomatal leaf-VPD, and ventilation physics."""

from __future__ import annotations

import math

import pytest

from custom_components.kraut_control.engine import (
    ActuatorRole,
    MoistureEffect,
    ThermalEffect,
    ZoneKind,
    absolute_humidity_g_m3,
    actual_vapor_pressure_kpa,
    actuator_side_effect_profile,
    air_vpd_kpa,
    carbon_filter_wear_multiplier,
    compute_psychrometrics,
    dew_point_c,
    effective_leaf_temperature_c,
    estimate_rh_at_temperature_pct,
    evaluate_ventilation_feasibility,
    leaf_vpd_kpa,
    saturation_vapor_pressure_kpa,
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


def test_actuator_side_effects_and_carbon_filter_humidity_wear() -> None:
    """Verify dehumidifier heat-trap detection during 60/60 drying and AKF wear curve."""
    dehum = actuator_side_effect_profile(ActuatorRole.DEHUMIDIFIER)
    assert dehum.thermal_effect is ThermalEffect.HEATS
    assert dehum.moisture_effect is MoistureEffect.DEHUMIDIFIES
    assert dehum.causes_heat_trap_in_closed_zone is True

    # In a 19.2 °C drying tent (max 20.0 °C), starting an in-tent compressor dehumidifier overheats
    assert would_dehumidifier_breach_temp_ceiling(19.2, 20.0, estimated_temp_rise_c=1.5) is True
    assert would_dehumidifier_breach_temp_ceiling(17.8, 20.0, estimated_temp_rise_c=1.5) is False

    assert carbon_filter_wear_multiplier(55.0) == 1.0
    assert carbon_filter_wear_multiplier(60.0) == 1.0
    assert carbon_filter_wear_multiplier(70.0) == pytest.approx(2.0)
    assert carbon_filter_wear_multiplier(80.0) == pytest.approx(5.0)


def test_psychrometrics_non_finite_rh_clamps_safely() -> None:
    """Non-finite RH inputs must clamp safely without relying on NaN comparison order."""
    from custom_components.kraut_control.engine import clamp_rh_pct

    assert clamp_rh_pct(math.nan) == 1.0
    assert clamp_rh_pct(math.inf) == 100.0
    assert clamp_rh_pct(-math.inf) == 1.0


def test_does_intake_worsen_dryness_distinguishes_dry_vs_synergistic_intake() -> None:
    """Distinguish dry-air cooling conflicts from cool/moist basement cooling synergy."""
    from custom_components.kraut_control.engine import does_intake_worsen_dryness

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
    """Missing RH must not discard temperature feasibility (CG-11 / CG-12)."""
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
