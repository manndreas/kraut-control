"""Deterministic tests for multi-sensor fusion, outlier rejection, and fallback."""

from __future__ import annotations

import math

import pytest

from custom_components.kraut_control.engine import (
    FusionStrategy,
    SensorPlacement,
    SensorSample,
    ZoneKind,
    fuse_sensor_samples,
    fuse_zone_environment,
)


def test_fusion_handles_empty_offline_and_out_of_bounds_samples() -> None:
    """Unavailable, NaN, and physically impossible readings must be isolated safely."""
    empty = fuse_sensor_samples([], min_valid=-40.0, max_valid=70.0)
    assert empty.value is None
    assert empty.degraded is True

    all_bad = fuse_sensor_samples(
        [
            SensorSample("s_dead", None, is_available=False),
            SensorSample("s_nan", math.nan, is_available=True),
            SensorSample("s_broken_ntc", -120.0, is_available=True),
            SensorSample("s_boiled", 145.0, is_available=True),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert all_bad.value is None
    assert all_bad.unavailable_sensor_ids == ("s_dead", "s_nan")
    assert all_bad.rejected_outlier_ids == ("s_broken_ntc", "s_boiled")
    assert all_bad.degraded is True


def test_median_outlier_rejection_drops_probe_touching_led_heatsink() -> None:
    """When >= 3 probes exist, a single probe sitting on a hot LED fixture is rejected."""
    samples = [
        SensorSample("canopy", 24.6, placement=SensorPlacement.CANOPY),
        SensorSample("lower", 24.2, placement=SensorPlacement.LOWER),
        SensorSample("fallen_on_led", 37.5, placement=SensorPlacement.CONTROLLER_PROBE),
    ]
    result = fuse_sensor_samples(
        samples,
        strategy=FusionStrategy.AVERAGE,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert result.value == pytest.approx(24.4)
    assert result.active_sensor_ids == ("canopy", "lower")
    assert result.rejected_outlier_ids == ("fallen_on_led",)
    assert result.degraded is True

    # Bimodal 2-vs-2 split around median must not discard every plausible sensor
    bimodal = fuse_sensor_samples(
        [
            SensorSample("a1", 20.0),
            SensorSample("a2", 20.0),
            SensorSample("b1", 30.0),
            SensorSample("b2", 30.0),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert bimodal.value == pytest.approx(25.0)
    assert bimodal.rejected_outlier_ids == ()


def test_weighting_strategies_and_canopy_battery_death_fallback() -> None:
    """Verify canopy-priority weighting, worst-case selection, and offline canopy fallback."""
    samples = [
        SensorSample("canopy", 26.0, placement=SensorPlacement.CANOPY),
        SensorSample("lower", 22.0, placement=SensorPlacement.LOWER),
    ]
    canopy_weighted = fuse_sensor_samples(
        samples,
        strategy=FusionStrategy.CANOPY_PRIORITY,
        min_valid=-40.0,
        max_valid=70.0,
    )
    # (26 * 3 + 22 * 1) / 4 = 25.0 °C
    assert canopy_weighted.value == pytest.approx(25.0)
    assert canopy_weighted.degraded is False

    worst_high = fuse_sensor_samples(
        samples,
        strategy=FusionStrategy.WORST_CASE,
        min_valid=-40.0,
        max_valid=70.0,
        worst_case_high=True,
    )
    worst_low = fuse_sensor_samples(
        samples,
        strategy=FusionStrategy.WORST_CASE,
        min_valid=-40.0,
        max_valid=70.0,
        worst_case_high=False,
    )
    assert worst_high.value == pytest.approx(26.0)
    assert worst_low.value == pytest.approx(22.0)

    # Canopy BLE battery dies -> seamless degraded fallback to lower probe
    fallback = fuse_sensor_samples(
        [
            SensorSample("canopy", None, placement=SensorPlacement.CANOPY, is_available=False),
            SensorSample("lower", 22.4, placement=SensorPlacement.LOWER),
        ],
        strategy=FusionStrategy.CANOPY_PRIORITY,
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert fallback.value == pytest.approx(22.4)
    assert fallback.unavailable_sensor_ids == ("canopy",)
    assert fallback.degraded is True


def test_fuse_zone_environment_growbox_vs_lung_room() -> None:
    """Growbox environment resolves leaf temperature while Lung Room leaves it unset."""
    tent_env, temp_res, rh_res = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[SensorSample("t1", 25.0, SensorPlacement.CANOPY)],
        humidity_samples=[SensorSample("h1", 58.0, SensorPlacement.CANOPY)],
        ir_leaf_samples=[SensorSample("ir1", 23.8, SensorPlacement.CANOPY)],
        is_lights_on=True,
        co2_ppm=620.0,
        ppfd_umol=780.0,
    )
    assert temp_res.degraded is False
    assert rh_res.degraded is False
    assert tent_env.temperature_c == pytest.approx(25.0)
    assert tent_env.relative_humidity_pct == pytest.approx(58.0)
    assert tent_env.leaf_temperature_c == pytest.approx(23.8)
    assert tent_env.co2_ppm == pytest.approx(620.0)

    # Growbox without IR probe uses stomatal offset model
    no_ir_tent, _, _ = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[SensorSample("t1", 25.0, SensorPlacement.CANOPY)],
        humidity_samples=[SensorSample("h1", 58.0, SensorPlacement.CANOPY)],
        is_lights_on=True,
    )
    assert no_ir_tent.leaf_temperature_c == pytest.approx(23.5)

    room_env, _, _ = fuse_zone_environment(
        ZoneKind.LUNG_ROOM,
        temperature_samples=[SensorSample("rt1", 21.0)],
        humidity_samples=[SensorSample("rh1", 49.0)],
        contact_open=True,
    )
    assert room_env.leaf_temperature_c is None
    assert room_env.contact_open is True

    # Offline temperature sensor yields leaf_temperature_c = None safely
    dead_tent, _, _ = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[SensorSample("t1", None, is_available=False)],
        humidity_samples=[SensorSample("h1", 55.0)],
    )
    assert dead_tent.temperature_c is None
    assert dead_tent.leaf_temperature_c is None


def test_cg13_two_probe_spread_and_stale_sensor_isolation() -> None:
    """CG-13: flag 2-probe spread > max_outlier_deviation and isolate stale probes."""
    # Within threshold (4.0 C): clean, not degraded
    ok_pair = fuse_sensor_samples(
        [
            SensorSample("canopy", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower", 28.0, placement=SensorPlacement.LOWER),
        ],
        strategy=FusionStrategy.AVERAGE,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert ok_pair.value == pytest.approx(26.0)
    assert ok_pair.probe_spread_detected is False
    assert ok_pair.degraded is False

    # Beyond threshold (7.0 C > 4.0 C): keep fused reading so control stays active, flag degraded
    spread_pair = fuse_sensor_samples(
        [
            SensorSample("canopy", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower", 31.0, placement=SensorPlacement.LOWER),
        ],
        strategy=FusionStrategy.AVERAGE,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert spread_pair.value == pytest.approx(27.5)
    assert spread_pair.active_sensor_ids == ("canopy", "lower")
    assert spread_pair.probe_spread_detected is True
    assert spread_pair.degraded is True

    # One stale probe falls back seamlessly to the remaining live probe
    stale_fallback = fuse_sensor_samples(
        [
            SensorSample("canopy_stale", None, is_available=False, is_stale=True),
            SensorSample("lower_live", 23.5, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert stale_fallback.value == pytest.approx(23.5)
    assert stale_fallback.active_sensor_ids == ("lower_live",)
    assert stale_fallback.stale_sensor_ids == ("canopy_stale",)
    assert stale_fallback.unavailable_sensor_ids == ()
    assert stale_fallback.probe_spread_detected is False
    assert stale_fallback.degraded is True

    # All probes stale -> value is None and stale_sensor_ids is populated
    all_stale = fuse_sensor_samples(
        [SensorSample("sole_probe", 25.0, is_available=True, is_stale=True)],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert all_stale.value is None
    assert all_stale.stale_sensor_ids == ("sole_probe",)
    assert all_stale.degraded is True
