"""Deterministic tests for psychrometrics, stomatal leaf-VPD, and ventilation physics."""

from __future__ import annotations

import math
import sys
from itertools import pairwise
from typing import TypedDict

import pytest

from custom_components.kraut_control.const import (
    ERV_MOISTURE_RECOVERY_EFFICIENCY,
    ERV_THERMAL_RECOVERY_EFFICIENCY,
    WRG_MOISTURE_RECOVERY_EFFICIENCY,
    WRG_THERMAL_RECOVERY_EFFICIENCY,
)
from custom_components.kraut_control.engine import (
    VentilationRecoveryType,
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
    recovery_efficiencies,
    rh_pct_for_leaf_vpd,
    would_dehumidifier_breach_temp_ceiling,
)


@pytest.mark.parametrize(
    ("raw_rh", "expected_rh"),
    [
        (-10.0, 1.0),
        (0.0, 1.0),
        (0.5, 1.0),
        (1.0, 1.0),
        (55.5, 55.5),
        (100.0, 100.0),
        (105.0, 100.0),
        (math.nan, 1.0),
        (math.inf, 100.0),
        (-math.inf, 1.0),
    ],
)
def test_clamp_rh_pct_bounds_and_non_finite_inputs(raw_rh: float, expected_rh: float) -> None:
    """RH clamping enforces [1.0, 100.0]% safely across bounds and non-finite sentinels."""
    assert clamp_rh_pct(raw_rh) == expected_rh


def test_psychrometric_monotonicity_and_zero_celsius_anchor() -> None:
    """Verify exact 0 °C Magnus anchor, VPD identities, and strict monotonicity."""
    assert saturation_vapor_pressure_kpa(0.0) == pytest.approx(0.61094, rel=1e-12)
    assert saturation_vapor_pressure_kpa(-0.0) == pytest.approx(0.61094, rel=1e-12)
    assert actual_vapor_pressure_kpa(25.0, 100.0) == pytest.approx(
        saturation_vapor_pressure_kpa(25.0),
        rel=1e-12,
    )

    temps = [-20.0, -5.0, 0.0, 10.0, 20.0, 25.0, 35.0, 50.0]
    svps = [saturation_vapor_pressure_kpa(t) for t in temps]
    ahs = [absolute_humidity_g_m3(t, 60.0) for t in temps]
    dew_points = [dew_point_c(t, 60.0) for t in temps]
    vpds_by_temp = [air_vpd_kpa(t, 60.0) for t in temps]
    assert all(a < b for a, b in pairwise(svps))
    assert all(a < b for a, b in pairwise(ahs))
    assert all(a < b for a, b in pairwise(dew_points))
    assert all(a < b for a, b in pairwise(vpds_by_temp))

    rhs = [5.0, 25.0, 50.0, 75.0, 95.0, 100.0]
    eas = [actual_vapor_pressure_kpa(25.0, rh) for rh in rhs]
    vpds_by_rh = [air_vpd_kpa(25.0, rh) for rh in rhs]
    dew_by_rh = [dew_point_c(25.0, rh) for rh in rhs]
    assert all(a < b for a, b in pairwise(eas))
    assert all(a > b for a, b in pairwise(vpds_by_rh))
    assert all(a < b for a, b in pairwise(dew_by_rh))

    for rh in rhs:
        assert air_vpd_kpa(25.0, rh) == pytest.approx(
            saturation_vapor_pressure_kpa(25.0) - actual_vapor_pressure_kpa(25.0, rh),
            abs=1e-12,
        )
        assert leaf_vpd_kpa(25.0, rh, 25.0) == pytest.approx(air_vpd_kpa(25.0, rh), abs=1e-12)
    # Warmer leaf than air increases vapor-pressure deficit above air VPD.
    assert leaf_vpd_kpa(24.0, 60.0, 26.0) > air_vpd_kpa(24.0, 60.0)


@pytest.mark.parametrize(
    ("temp_c", "rh_pct"),
    [
        (-20.0, 70.0),
        (0.0, 50.0),
        (5.0, 85.0),
        (18.0, 58.0),
        (20.0, 45.0),
        (25.0, 60.0),
        (29.5, 72.0),
        (40.0, 25.0),
    ],
)
def test_dew_point_vapor_pressure_roundtrip_identity(temp_c: float, rh_pct: float) -> None:
    """Saturation pressure at the dew point must equal actual ambient vapor pressure."""
    t_dew = dew_point_c(temp_c, rh_pct)
    assert t_dew < temp_c
    assert saturation_vapor_pressure_kpa(t_dew) == pytest.approx(
        actual_vapor_pressure_kpa(temp_c, rh_pct),
        rel=1e-9,
    )


def test_standard_grow_canopy_psychrometrics_and_condensation_flag() -> None:
    """Verify all PsychrometricMetrics fields, default leaf fallback, and condensation bounds."""
    metrics = compute_psychrometrics(25.0, 60.0, leaf_temp_c=23.5)
    assert metrics.air_temp_c == 25.0
    assert metrics.relative_humidity_pct == 60.0
    assert metrics.leaf_temp_c == 23.5
    assert metrics.saturation_vapor_pressure_air_kpa == pytest.approx(3.1617, abs=1e-4)
    assert metrics.actual_vapor_pressure_kpa == pytest.approx(1.897, abs=1e-4)
    assert metrics.air_vpd_kpa == pytest.approx(1.2647, abs=1e-4)
    assert metrics.leaf_vpd_kpa == pytest.approx(0.9928, abs=1e-4)
    assert metrics.dew_point_c == pytest.approx(16.698, abs=1e-3)
    assert metrics.air_dew_point_spread_c == pytest.approx(8.302, abs=1e-3)
    assert metrics.leaf_dew_point_spread_c == pytest.approx(6.802, abs=1e-3)
    assert metrics.absolute_humidity_g_m3 == pytest.approx(13.786, abs=1e-3)
    assert metrics.condensation_risk is False

    # Omitting leaf_temp_c defaults leaf temperature to air temperature.
    air_only = compute_psychrometrics(25.0, 60.0)
    assert air_only.leaf_temp_c == 25.0
    assert air_only.leaf_vpd_kpa == air_only.air_vpd_kpa
    assert air_only.leaf_dew_point_spread_c == air_only.air_dew_point_spread_c

    # Strict '<' boundary on min_dew_point_spread_c: exact equality is safe, slightly below triggers.
    exact_spread = metrics.leaf_dew_point_spread_c
    assert (
        compute_psychrometrics(
            25.0, 60.0, leaf_temp_c=23.5, min_dew_point_spread_c=exact_spread
        ).condensation_risk
        is False
    )
    assert (
        compute_psychrometrics(
            25.0, 60.0, leaf_temp_c=23.5, min_dew_point_spread_c=exact_spread + 0.01
        ).condensation_risk
        is True
    )

    # Sub-dewpoint cold leaf triggers condensation risk and clamps Leaf VPD to 0.0 kPa.
    wet_leaf = compute_psychrometrics(22.0, 88.0, leaf_temp_c=19.0, min_dew_point_spread_c=2.5)
    assert wet_leaf.leaf_vpd_kpa == 0.0
    assert wet_leaf.condensation_risk is True
    assert leaf_vpd_kpa(22.0, 95.0, 18.0) == 0.0
    assert air_vpd_kpa(22.0, 105.0) == 0.0


class _LeafTempOptions(TypedDict, total=False):
    """Typed optional keyword arguments for ``effective_leaf_temperature_c``."""

    ir_leaf_temp_c: float | None
    minutes_since_light_transition: float | None
    stomatal_ramp_minutes: float
    ir_clamp_delta_c: float


class _IntakeOverrides(TypedDict, total=False):
    """Typed optional overrides for ``does_intake_worsen_dryness`` telemetry."""

    tent_temp_c: float
    tent_rh_pct: float
    tent_leaf_temp_c: float
    source_temp_c: float
    source_rh_pct: float


@pytest.mark.parametrize(
    ("is_lights_on", "options", "expected_temp"),
    [
        pytest.param(True, {}, 23.5, id="day_steady_state"),
        pytest.param(False, {}, 25.0, id="night_steady_state"),
        pytest.param(
            False,
            {"minutes_since_light_transition": 0.0, "stomatal_ramp_minutes": 15.0},
            23.5,
            id="lights_off_ramp_start",
        ),
        pytest.param(
            False,
            {"minutes_since_light_transition": 7.5, "stomatal_ramp_minutes": 15.0},
            24.25,
            id="lights_off_mid_ramp",
        ),
        pytest.param(
            True,
            {"minutes_since_light_transition": 7.5, "stomatal_ramp_minutes": 15.0},
            24.25,
            id="lights_on_mid_ramp",
        ),
        pytest.param(
            True,
            {"minutes_since_light_transition": -5.0, "stomatal_ramp_minutes": 15.0},
            25.0,
            id="negative_elapsed_clamps_to_start",
        ),
        pytest.param(
            True,
            {"minutes_since_light_transition": 20.0, "stomatal_ramp_minutes": 15.0},
            23.5,
            id="completed_ramp",
        ),
        pytest.param(
            True,
            {"minutes_since_light_transition": 3.0, "stomatal_ramp_minutes": 0.0},
            23.5,
            id="zero_duration_ramp",
        ),
        pytest.param(
            True,
            {"minutes_since_light_transition": math.nan},
            23.5,
            id="nan_transition_minutes",
        ),
        pytest.param(
            True,
            {"minutes_since_light_transition": 5.0, "stomatal_ramp_minutes": math.nan},
            23.5,
            id="nan_ramp_duration",
        ),
        pytest.param(
            True,
            {"minutes_since_light_transition": 5.0, "stomatal_ramp_minutes": math.inf},
            23.5,
            id="inf_ramp_duration",
        ),
        pytest.param(
            True,
            {"ir_leaf_temp_c": 23.2, "ir_clamp_delta_c": 5.0},
            23.2,
            id="ir_in_range_unclamped",
        ),
        pytest.param(
            True,
            {"ir_leaf_temp_c": 40.0, "ir_clamp_delta_c": 5.0},
            30.0,
            id="ir_hot_driver_clamped_high",
        ),
        pytest.param(
            True,
            {"ir_leaf_temp_c": 10.0, "ir_clamp_delta_c": 5.0},
            20.0,
            id="ir_cold_wall_clamped_low",
        ),
        pytest.param(
            True,
            {"ir_leaf_temp_c": 40.0, "ir_clamp_delta_c": -3.0},
            28.0,
            id="ir_negative_clamp_uses_abs",
        ),
        pytest.param(
            True,
            {"ir_leaf_temp_c": 40.0, "ir_clamp_delta_c": math.nan},
            30.0,
            id="ir_nan_clamp_uses_default",
        ),
        pytest.param(
            True,
            {"ir_leaf_temp_c": math.nan},
            23.5,
            id="ir_nan_falls_back_to_stomatal",
        ),
        pytest.param(
            True,
            {"ir_leaf_temp_c": math.inf},
            23.5,
            id="ir_inf_falls_back_to_stomatal",
        ),
    ],
)
def test_effective_leaf_temperature_stomatal_ramps_and_ir_clamping(
    is_lights_on: bool,
    options: _LeafTempOptions,
    expected_temp: float,
) -> None:
    """Resolve stomatal day/night ramps and clamp mis-aimed IR probes safely."""
    assert effective_leaf_temperature_c(
        25.0,
        is_lights_on=is_lights_on,
        **options,
    ) == pytest.approx(expected_temp)


def test_pre_lights_off_cooling_rh_spike_prediction_and_roundtrip() -> None:
    """Cooling constant-moisture tent air predicts RH spikes and round-trips cleanly."""
    ah_before = absolute_humidity_g_m3(25.0, 55.0)
    predicted_rh = estimate_rh_at_temperature_pct(25.0, 55.0, 19.0)
    assert predicted_rh == pytest.approx(77.71, abs=0.1)
    assert absolute_humidity_g_m3(19.0, predicted_rh) == pytest.approx(ah_before, rel=1e-3)
    # Re-warming the cooled parcel recovers the original RH.
    assert estimate_rh_at_temperature_pct(19.0, predicted_rh, 25.0) == pytest.approx(55.0, abs=0.05)

    # Extreme drop below dew point clamps cleanly at 100% RH; extreme heating clamps at 1% RH.
    assert estimate_rh_at_temperature_pct(25.0, 80.0, 10.0) == 100.0
    assert estimate_rh_at_temperature_pct(5.0, 10.0, 65.0) == 1.0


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
    assert summer_check.source_zone is ZoneKind.OUTDOOR
    assert summer_check.target_zone is ZoneKind.LUNG_ROOM
    assert summer_check.temp_axis_known is True
    assert summer_check.humidity_axis_known is True
    assert summer_check.temp_delta_c == pytest.approx(-2.0, abs=1e-3)
    assert summer_check.absolute_humidity_delta_g_m3 > 3.5
    assert summer_check.can_cool_target is True
    assert summer_check.can_heat_target is False
    assert summer_check.can_dehumidify_target is False
    assert summer_check.can_humidify_target is True
    assert summer_check.cooling_authority_exhausted is False
    assert summer_check.drying_authority_exhausted is True
    assert summer_check.bypass_active is False

    # Tent already cooled down to within radiation floor of Lung Room -> freeze PI windup.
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

    # Tiny negative deltas that round to zero normalize to +0.0 (never -0.0).
    near_zero = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.LUNG_ROOM,
        source_temp_c=22.0 - 1e-4,
        source_rh_pct=50.0,
        target_zone=ZoneKind.GROWBOX,
        target_temp_c=22.0,
        target_rh_pct=50.0,
    )
    assert near_zero.temp_delta_c == 0.0
    assert math.copysign(1.0, near_zero.temp_delta_c) > 0.0
    assert near_zero.absolute_humidity_delta_g_m3 == 0.0
    assert math.copysign(1.0, near_zero.absolute_humidity_delta_g_m3) > 0.0


@pytest.mark.parametrize(
    ("recovery_type", "expected"),
    [
        (VentilationRecoveryType.NONE, (0.0, 0.0)),
        (
            VentilationRecoveryType.HEAT_RECOVERY,
            (WRG_THERMAL_RECOVERY_EFFICIENCY, WRG_MOISTURE_RECOVERY_EFFICIENCY),
        ),
        (
            VentilationRecoveryType.ENTHALPY,
            (ERV_THERMAL_RECOVERY_EFFICIENCY, ERV_MOISTURE_RECOVERY_EFFICIENCY),
        ),
    ],
)
def test_recovery_efficiencies_by_exchanger_type(
    recovery_type: VentilationRecoveryType,
    expected: tuple[float, float],
) -> None:
    """Return configured (thermal, moisture) efficiencies for NONE, WRG, and ERV units."""
    assert recovery_efficiencies(recovery_type) == expected


def test_ventilation_feasibility_wrg_erv_and_summer_bypass() -> None:
    """Model WRG/ERV post-exchanger supply air and summer bypass damper conditions."""
    # Direct ventilation ignores summer_bypass even when outdoor air is cool and room is warm.
    direct = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=15.0,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.NONE,
        summer_bypass=True,
    )
    assert direct.bypass_active is False
    assert direct.temp_delta_c == pytest.approx(-9.0)
    assert direct.can_cool_target is True

    # WRG (88% thermal, 0% moisture) without bypass: 9 °C split leaves only -1.08 °C (< 1.5 °C).
    wrg_small_split = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=14.0,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=23.0,
        target_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=False,
    )
    assert wrg_small_split.bypass_active is False
    assert wrg_small_split.temp_delta_c == pytest.approx(-1.08, abs=1e-3)
    assert wrg_small_split.can_cool_target is False
    assert wrg_small_split.can_heat_target is False
    assert wrg_small_split.cooling_authority_exhausted is True
    # Moisture is unrecovered in WRG -> dry outdoor air still dehumidifies fully.
    assert wrg_small_split.can_dehumidify_target is True
    assert wrg_small_split.drying_authority_exhausted is False

    # WRG with large winter split (17 °C -> -2.04 °C >= 1.5 °C) retains residual cooling.
    wrg_winter_split = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=5.0,
        source_rh_pct=60.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=22.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=False,
    )
    assert wrg_winter_split.temp_delta_c == pytest.approx(-2.04, abs=1e-3)
    assert wrg_winter_split.can_cool_target is True
    assert wrg_winter_split.cooling_authority_exhausted is False

    # WRG with hot outdoor air (+16 °C -> +1.92 °C >= 1.5 °C) can heat the room.
    wrg_hot_outdoor = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=38.0,
        source_rh_pct=30.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=22.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=False,
    )
    assert wrg_hot_outdoor.temp_delta_c == pytest.approx(1.92, abs=1e-3)
    assert wrg_hot_outdoor.can_heat_target is True
    assert wrg_hot_outdoor.can_cool_target is False
    assert wrg_hot_outdoor.cooling_authority_exhausted is True

    # WRG with summer bypass enabled opens damper on cool night (>= 10 °C) and warm room (>= 22 °C).
    wrg_bypass_open = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=15.0,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert wrg_bypass_open.bypass_active is True
    assert wrg_bypass_open.temp_delta_c == pytest.approx(-9.0, abs=1e-3)
    assert wrg_bypass_open.can_cool_target is True
    assert wrg_bypass_open.cooling_authority_exhausted is False

    # Summer bypass stays closed when outdoor < 10 °C, room < comfort threshold, or outdoor >= room.
    wrg_winter_closed = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=9.5,
        source_rh_pct=60.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert wrg_winter_closed.bypass_active is False
    assert wrg_winter_closed.temp_delta_c == pytest.approx(-1.74, abs=1e-3)

    wrg_cool_room_closed = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=15.0,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=21.5,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert wrg_cool_room_closed.bypass_active is False
    assert wrg_cool_room_closed.can_cool_target is False

    wrg_warmer_outdoor_closed = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=26.0,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=55.0,
        recovery_type=VentilationRecoveryType.HEAT_RECOVERY,
        summer_bypass=True,
    )
    assert wrg_warmer_outdoor_closed.bypass_active is False

    # ERV (82% thermal, 58% moisture) attenuates marginal AH splits below dehumidification deadband.
    raw_ah_delta = absolute_humidity_g_m3(20.0, 50.0) - absolute_humidity_g_m3(22.0, 50.0)
    assert raw_ah_delta < -0.5
    erv_marginal = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=20.0,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=22.0,
        target_rh_pct=50.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=False,
    )
    assert erv_marginal.bypass_active is False
    assert erv_marginal.temp_delta_c == pytest.approx(-0.36, abs=1e-3)
    assert erv_marginal.absolute_humidity_delta_g_m3 == pytest.approx(
        (1.0 - ERV_MOISTURE_RECOVERY_EFFICIENCY) * raw_ah_delta,
        abs=1e-2,
    )
    assert erv_marginal.can_dehumidify_target is False
    assert erv_marginal.drying_authority_exhausted is True

    # ERV summer bypass restores full unrecovered thermal and moisture exchange.
    erv_bypass = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=15.0,
        source_rh_pct=60.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=24.0,
        target_rh_pct=60.0,
        recovery_type=VentilationRecoveryType.ENTHALPY,
        summer_bypass=True,
    )
    expected_unrecovered_ah_delta = absolute_humidity_g_m3(15.0, 60.0) - absolute_humidity_g_m3(
        24.0, 60.0
    )
    assert erv_bypass.bypass_active is True
    assert erv_bypass.temp_delta_c == pytest.approx(-9.0, abs=1e-3)
    assert erv_bypass.absolute_humidity_delta_g_m3 == pytest.approx(
        expected_unrecovered_ah_delta,
        abs=1e-2,
    )
    assert erv_bypass.can_cool_target is True
    assert erv_bypass.can_dehumidify_target is True


def test_dehumidifier_heat_trap_and_carbon_filter_humidity_wear() -> None:
    """Verify dehumidifier heat-trap boundaries and quadratic AKF humidity wear curve."""
    # In a 19.2 °C drying tent (max 20.0 °C), starting an in-tent compressor dehumidifier overheats.
    assert would_dehumidifier_breach_temp_ceiling(19.2, 20.0, estimated_temp_rise_c=1.5) is True
    assert would_dehumidifier_breach_temp_ceiling(17.8, 20.0, estimated_temp_rise_c=1.5) is False
    # Exact ceiling equality does not breach (strict '>').
    assert would_dehumidifier_breach_temp_ceiling(18.5, 20.0, estimated_temp_rise_c=1.5) is False
    # Negative rise clamps to 0.0 (never subtracts temperature); NaN falls back to 1.5 °C.
    assert would_dehumidifier_breach_temp_ceiling(20.1, 20.0, estimated_temp_rise_c=-2.0) is True
    assert would_dehumidifier_breach_temp_ceiling(19.5, 20.0, estimated_temp_rise_c=-2.0) is False
    assert (
        would_dehumidifier_breach_temp_ceiling(19.2, 20.0, estimated_temp_rise_c=math.nan) is True
    )
    assert (
        would_dehumidifier_breach_temp_ceiling(18.0, 20.0, estimated_temp_rise_c=math.inf) is True
    )

    assert carbon_filter_wear_multiplier(math.nan) == 1.0
    assert carbon_filter_wear_multiplier(-math.inf) == 1.0
    assert carbon_filter_wear_multiplier(55.0) == 1.0
    assert carbon_filter_wear_multiplier(60.0) == 1.0
    assert carbon_filter_wear_multiplier(65.0) == pytest.approx(1.25)
    assert carbon_filter_wear_multiplier(70.0) == pytest.approx(2.0)
    assert carbon_filter_wear_multiplier(80.0) == pytest.approx(5.0)
    assert carbon_filter_wear_multiplier(100.0) == pytest.approx(17.0)
    assert carbon_filter_wear_multiplier(120.0) == pytest.approx(17.0)
    assert carbon_filter_wear_multiplier(math.inf) == pytest.approx(17.0)

    wear_curve = [carbon_filter_wear_multiplier(float(rh)) for rh in range(0, 110, 5)]
    assert all(a <= b for a, b in pairwise(wear_curve))


def test_does_intake_worsen_dryness_distinguishes_dry_vs_synergistic_intake() -> None:
    """Distinguish dry-air cooling conflicts from cool/moist basement cooling synergy."""
    # Warm & dry tent (27.5 °C / 45% RH) with dry room (23.5 °C / 32% RH) -> worsens dryness.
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
    # Cool, moist basement (20 °C / 70% RH) lowers both canopy temp and Leaf VPD -> synergistic.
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
    # Without an explicit VPD upper target, synergistic cooling still returns False.
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=27.0,
            tent_rh_pct=55.0,
            tent_leaf_temp_c=25.5,
            source_temp_c=20.0,
            source_rh_pct=70.0,
            vpd_active=True,
            target_vpd_high_kpa=None,
        )
        is False
    )
    # Source air with >= tent absolute humidity never dries the tent.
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
    # Mixing brings Leaf VPD directly into target band -> no conflict.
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
    # Nighttime RH-only mode (vpd_active=False): dry room drops RH -> True; cool moist raises -> False.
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
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=23.0,
            tent_rh_pct=50.0,
            tent_leaf_temp_c=23.0,
            source_temp_c=20.0,
            source_rh_pct=30.0,
            vpd_active=False,
            mix_fraction=-0.5,
        )
        is True
    )
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=25.0,
            tent_rh_pct=50.0,
            tent_leaf_temp_c=25.0,
            source_temp_c=16.0,
            source_rh_pct=75.0,
            vpd_active=False,
            mix_fraction=2.0,
        )
        is False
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


@pytest.mark.parametrize(
    "override",
    [
        pytest.param({"tent_temp_c": math.nan}, id="nan_tent_temp"),
        pytest.param({"tent_temp_c": -243.04}, id="pole_tent_temp"),
        pytest.param({"source_temp_c": math.inf}, id="inf_source_temp"),
        pytest.param({"tent_leaf_temp_c": -273.15}, id="abs_zero_leaf_temp"),
        pytest.param({"tent_rh_pct": math.nan}, id="nan_tent_rh"),
        pytest.param({"source_rh_pct": math.inf}, id="inf_source_rh"),
    ],
)
def test_does_intake_worsen_dryness_fails_conservatively_on_invalid_telemetry(
    override: _IntakeOverrides,
) -> None:
    """Any non-finite or out-of-domain telemetry fails conservatively to True."""
    tent_temp_c = override.get("tent_temp_c", 25.0)
    tent_rh_pct = override.get("tent_rh_pct", 50.0)
    tent_leaf_temp_c = override.get("tent_leaf_temp_c", 24.0)
    source_temp_c = override.get("source_temp_c", 20.0)
    source_rh_pct = override.get("source_rh_pct", 40.0)
    assert (
        does_intake_worsen_dryness(
            tent_temp_c=tent_temp_c,
            tent_rh_pct=tent_rh_pct,
            tent_leaf_temp_c=tent_leaf_temp_c,
            source_temp_c=source_temp_c,
            source_rh_pct=source_rh_pct,
            vpd_active=False,
        )
        is True
    )


def test_ventilation_feasibility_single_axis_partial_sensors() -> None:
    """Missing or non-finite RH must not discard temperature feasibility."""
    # Hot attic (30 °C, RH missing) vs 25 °C tent -> temperature axis still rejects cooling.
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
    assert hot_no_rh.absolute_humidity_delta_g_m3 == 0.0

    # Cool outdoor temp-only sensor (14 °C, RH NaN) vs 22 °C room -> KWL cooling works.
    cool_outdoor = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=14.0,
        source_rh_pct=math.nan,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=22.0,
        target_rh_pct=58.0,
    )
    assert cool_outdoor.temp_axis_known is True
    assert cool_outdoor.humidity_axis_known is False
    assert cool_outdoor.can_cool_target is True
    assert cool_outdoor.cooling_authority_exhausted is False
    assert cool_outdoor.can_dehumidify_target is False

    # Missing target RH also marks only humidity unknown.
    missing_target_rh = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=14.0,
        source_rh_pct=50.0,
        target_zone=ZoneKind.LUNG_ROOM,
        target_temp_c=22.0,
        target_rh_pct=None,
    )
    assert missing_target_rh.temp_axis_known is True
    assert missing_target_rh.humidity_axis_known is False
    assert missing_target_rh.can_cool_target is True

    # Missing either temperature -> both axes unknown & fail closed.
    for src_t, tgt_t in ((None, 25.0), (20.0, None)):
        missing_temp = evaluate_ventilation_feasibility(
            source_zone=ZoneKind.LUNG_ROOM,
            source_temp_c=src_t,
            source_rh_pct=50.0,
            target_zone=ZoneKind.GROWBOX,
            target_temp_c=tgt_t,
            target_rh_pct=55.0,
        )
        assert missing_temp.temp_axis_known is False
        assert missing_temp.humidity_axis_known is False
        assert missing_temp.can_cool_target is False
        assert missing_temp.can_heat_target is False
        assert missing_temp.can_dehumidify_target is False
        assert missing_temp.can_humidify_target is False
        assert missing_temp.cooling_authority_exhausted is True
        assert missing_temp.drying_authority_exhausted is True
        assert missing_temp.temp_delta_c == 0.0
        assert missing_temp.absolute_humidity_delta_g_m3 == 0.0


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
    assert math.isnan(metrics.actual_vapor_pressure_kpa)
    assert math.isnan(metrics.air_vpd_kpa)
    assert math.isnan(metrics.leaf_vpd_kpa)
    assert math.isnan(metrics.dew_point_c)
    assert math.isnan(metrics.air_dew_point_spread_c)
    assert math.isnan(metrics.leaf_dew_point_spread_c)
    assert math.isnan(metrics.absolute_humidity_g_m3)
    assert metrics.condensation_risk is False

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

    assert dew_point_c(-0.0, 100.0) == 0.0

    near_pole = math.nextafter(-243.04, 0.0)
    for extreme_t in (near_pole, 1e20, sys.float_info.max):
        svp = saturation_vapor_pressure_kpa(extreme_t)
        assert math.isfinite(svp) and svp >= 0.0
        for rh in (1.0, 50.0, 100.0):
            td = dew_point_c(extreme_t, rh)
            assert math.isfinite(td)
            assert td <= extreme_t


@pytest.mark.parametrize(
    ("air_temp_c", "leaf_temp_c", "target_vpd_kpa"),
    [
        (20.0, 19.0, 0.8),
        (25.0, 23.5, 1.0),
        (28.0, 26.5, 1.4),
        (22.0, 22.0, 0.6),
    ],
)
def test_rh_pct_for_leaf_vpd_roundtrips_across_canopy_regimes(
    air_temp_c: float,
    leaf_temp_c: float,
    target_vpd_kpa: float,
) -> None:
    """Leaf-VPD inversion round-trips to within 0.01 kPa (0.1% RH resolution)."""
    rh_for_target = rh_pct_for_leaf_vpd(air_temp_c, leaf_temp_c, target_vpd_kpa)
    assert leaf_vpd_kpa(air_temp_c, rh_for_target, leaf_temp_c) == pytest.approx(
        target_vpd_kpa,
        abs=0.01,
    )


def test_rh_inversions_handle_underflow_caps_and_non_finite_inputs() -> None:
    """RH inversions guard SVP underflow (zero-division), caps, and NaN without false humidifying."""
    # Below ~-237 °C Magnus SVP underflows to 0.0; cooling moist air there saturates to 100%.
    assert estimate_rh_at_temperature_pct(25.0, 50.0, -240.0) == 100.0
    # Zero moisture from a -240 °C parcel warmed to 25 °C clamps to minimum valid RH (1%).
    assert estimate_rh_at_temperature_pct(-240.0, 50.0, 25.0) == 1.0
    # Out-of-domain / NaN temperatures fail closed to minimum valid RH instead of raising.
    assert estimate_rh_at_temperature_pct(25.0, 50.0, -243.04) == 1.0
    assert estimate_rh_at_temperature_pct(math.nan, 50.0, 20.0) == 1.0

    # Max RH cap, negative target VPD (treated as 0.0 kPa), and +inf target VPD (min RH).
    assert rh_pct_for_leaf_vpd(24.0, 24.0, 0.2, max_rh_pct=65.0) == 65.0
    assert rh_pct_for_leaf_vpd(24.0, 24.0, -0.5) == 100.0
    assert rh_pct_for_leaf_vpd(24.0, 24.0, math.inf) == 1.0
    assert rh_pct_for_leaf_vpd(24.0, 24.0, 0.5, max_rh_pct=math.nan) == 1.0

    # NaN target VPD or invalid temps must return mold-safe MIN_VALID_RH_PCT (never ~91% RH).
    assert rh_pct_for_leaf_vpd(25.0, 23.5, math.nan) == 1.0
    assert rh_pct_for_leaf_vpd(-243.04, 23.5, 1.0) == 1.0
    assert rh_pct_for_leaf_vpd(25.0, math.nan, 1.0) == 1.0
    # Underflowed air SVP (es_air == 0.0): warm leaf needs max RH (capped); cold leaf needs min RH.
    assert rh_pct_for_leaf_vpd(-240.0, 25.0, 1.0, max_rh_pct=65.0) == 65.0
    assert rh_pct_for_leaf_vpd(-240.0, -240.0, 1.0) == 1.0


def test_compute_psychrometrics_invalid_leaf_temp_falls_back_to_air_temp() -> None:
    """Invalid leaf_temp_c falls back to air_temp_c so condensation_risk never silently clears."""
    for bad_leaf_temp in (math.nan, -243.04, -math.inf):
        humid_bad_leaf = compute_psychrometrics(
            22.0,
            92.0,
            leaf_temp_c=bad_leaf_temp,
            min_dew_point_spread_c=2.5,
        )
        assert humid_bad_leaf.leaf_temp_c == 22.0
        assert humid_bad_leaf.condensation_risk is True
