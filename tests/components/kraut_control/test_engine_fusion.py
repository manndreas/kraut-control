"""Deterministic tests for multi-sensor fusion, outlier rejection, and fallback."""

from __future__ import annotations

import math
from datetime import UTC, datetime

import pytest

from custom_components.kraut_control.engine import (
    FusionConfig,
    FusionStrategy,
    SensorPlacement,
    SensorSample,
    ZoneEnvironment,
    ZoneFusionInputs,
    ZoneKind,
    fuse_sensor_samples,
    fuse_zone_environment,
)
from custom_components.kraut_control.engine.fusion import is_zone_stratified


def test_empty_single_offline_stale_and_bounds_filtering() -> None:
    """Empty, unavailable, stale, non-finite, and out-of-bounds samples are isolated safely."""
    empty = fuse_sensor_samples([], min_valid=-40.0, max_valid=70.0)
    assert empty.value is None
    assert empty.active_sensor_ids == ()
    assert empty.rejected_outlier_ids == ()
    assert empty.unavailable_sensor_ids == ()
    assert empty.stale_sensor_ids == ()
    assert empty.monitor_only_sensor_ids == ()
    assert empty.min_value is None
    assert empty.max_value is None
    assert empty.top_value is None
    assert empty.bottom_value is None
    assert empty.stratification_delta is None
    assert empty.thermal_value is None
    assert empty.mold_value is None
    assert empty.probe_spread_detected is False
    assert empty.degraded is True

    # Single healthy sensor populates all non-stratified metrics without degradation.
    single = fuse_sensor_samples(
        [SensorSample("solo", 24.5, placement=SensorPlacement.CANOPY)],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert single.value == pytest.approx(24.5)
    assert single.active_sensor_ids == ("solo",)
    assert single.min_value == pytest.approx(24.5)
    assert single.max_value == pytest.approx(24.5)
    assert single.thermal_value == pytest.approx(24.5)
    assert single.mold_value == pytest.approx(24.5)
    assert single.top_value is None
    assert single.bottom_value is None
    assert single.stratification_delta is None
    assert single.probe_spread_detected is False
    assert single.degraded is False

    # Stale takes precedence over unavailable/bounds; non-finite and None are unavailable.
    all_bad = fuse_sensor_samples(
        [
            SensorSample("s_dead", None, is_available=False),
            SensorSample("s_offline_val", 24.0, is_available=False),
            SensorSample("s_none_avail", None, is_available=True),
            SensorSample("s_nan", math.nan, is_available=True),
            SensorSample("s_pos_inf", math.inf, is_available=True),
            SensorSample("s_neg_inf", -math.inf, is_available=True),
            SensorSample("s_stale_avail", 25.0, is_available=True, is_stale=True),
            SensorSample("s_stale_dead", None, is_available=False, is_stale=True),
            SensorSample("s_broken_ntc", -120.0, is_available=True),
            SensorSample("s_boiled", 145.0, is_available=True),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert all_bad.value is None
    assert all_bad.unavailable_sensor_ids == (
        "s_dead",
        "s_offline_val",
        "s_none_avail",
        "s_nan",
        "s_pos_inf",
        "s_neg_inf",
    )
    assert all_bad.stale_sensor_ids == ("s_stale_avail", "s_stale_dead")
    assert all_bad.rejected_outlier_ids == ("s_broken_ntc", "s_boiled")
    assert all_bad.degraded is True

    # Exact inclusive physical bounds are accepted without degradation.
    inclusive = fuse_sensor_samples(
        [
            SensorSample("at_min", -40.0),
            SensorSample("at_max", 70.0),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert inclusive.value == pytest.approx(15.0)
    assert inclusive.min_value == pytest.approx(-40.0)
    assert inclusive.max_value == pytest.approx(70.0)
    assert inclusive.active_sensor_ids == ("at_min", "at_max")
    assert inclusive.rejected_outlier_ids == ()
    assert inclusive.degraded is False

    # NaN or inverted bounds fail closed safely.
    for low, high in ((math.nan, 70.0), (-40.0, math.nan), (70.0, -40.0)):
        bad_bounds = fuse_sensor_samples(
            [SensorSample("ok", 25.0)],
            min_valid=low,
            max_valid=high,
        )
        assert bad_bounds.value is None
        assert bad_bounds.rejected_outlier_ids == ("ok",)
        assert bad_bounds.degraded is True


def test_monitor_only_probes_are_strictly_isolated() -> None:
    """Monitor-only probes never enter fusion, fault classification, or degraded status."""
    mixed = fuse_sensor_samples(
        [
            SensorSample("canopy", 24.5, placement=SensorPlacement.CANOPY),
            SensorSample("mon_hot", 999.0, placement=SensorPlacement.MONITOR_ONLY),
            SensorSample("mon_stale", 25.0, placement=SensorPlacement.MONITOR_ONLY, is_stale=True),
            SensorSample(
                "mon_dead", None, placement=SensorPlacement.MONITOR_ONLY, is_available=False
            ),
            SensorSample("mon_nan", math.nan, placement=SensorPlacement.MONITOR_ONLY),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert mixed.value == pytest.approx(24.5)
    assert mixed.active_sensor_ids == ("canopy",)
    assert mixed.monitor_only_sensor_ids == ("mon_hot", "mon_stale", "mon_dead", "mon_nan")
    assert mixed.unavailable_sensor_ids == ()
    assert mixed.stale_sensor_ids == ()
    assert mixed.rejected_outlier_ids == ()
    assert mixed.degraded is False

    only_monitor = fuse_sensor_samples(
        [SensorSample("mon_1", 25.0, placement=SensorPlacement.MONITOR_ONLY)],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert only_monitor.value is None
    assert only_monitor.monitor_only_sensor_ids == ("mon_1",)
    assert only_monitor.degraded is True


def test_weighting_strategies_placement_weights_and_canopy_fallback() -> None:
    """Verify placement weights, worst-case selection, ties, and offline canopy fallback."""
    pair = [
        SensorSample("canopy", 26.0, placement=SensorPlacement.CANOPY),
        SensorSample("lower", 22.0, placement=SensorPlacement.LOWER),
    ]
    canopy_pair = fuse_sensor_samples(
        pair,
        strategy=FusionStrategy.CANOPY_PRIORITY,
        min_valid=-40.0,
        max_valid=70.0,
    )
    # (26 * 3.0 + 22 * 1.0) / 4.0 = 25.0 °C
    assert canopy_pair.value == pytest.approx(25.0)
    assert canopy_pair.min_value == pytest.approx(22.0)
    assert canopy_pair.max_value == pytest.approx(26.0)
    assert canopy_pair.degraded is False

    # Exercise every control placement weight: CANOPY=3.0, CONTROLLER_PROBE=1.5, UPPER=1.0, LOWER=1.0.
    all_placements = fuse_sensor_samples(
        [
            SensorSample("canopy", 25.0, placement=SensorPlacement.CANOPY),
            SensorSample("ctrl", 26.0, placement=SensorPlacement.CONTROLLER_PROBE),
            SensorSample("upper", 28.5, placement=SensorPlacement.UPPER),
            SensorSample("lower", 22.0, placement=SensorPlacement.LOWER),
        ],
        strategy=FusionStrategy.CANOPY_PRIORITY,
        min_valid=-40.0,
        max_valid=70.0,
    )
    # (25.0*3.0 + 26.0*1.5 + 28.5*1.0 + 22.0*1.0) / 6.5 = 164.5 / 6.5 = 25.308
    assert all_placements.value == pytest.approx(25.308)
    assert all_placements.min_value == pytest.approx(22.0)
    assert all_placements.max_value == pytest.approx(28.5)
    assert all_placements.degraded is False

    worst_high = fuse_sensor_samples(
        pair,
        strategy=FusionStrategy.WORST_CASE,
        min_valid=-40.0,
        max_valid=70.0,
        worst_case_high=True,
    )
    worst_low = fuse_sensor_samples(
        pair,
        strategy=FusionStrategy.WORST_CASE,
        min_valid=-40.0,
        max_valid=70.0,
        worst_case_high=False,
    )
    assert worst_high.value == pytest.approx(26.0)
    assert worst_low.value == pytest.approx(22.0)

    # Tied readings produce clean exact results with zero spread.
    tied = fuse_sensor_samples(
        [
            SensorSample("c1", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("c2", 24.0, placement=SensorPlacement.CANOPY),
        ],
        strategy=FusionStrategy.AVERAGE,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert tied.value == pytest.approx(24.0)
    assert tied.min_value == pytest.approx(24.0)
    assert tied.max_value == pytest.approx(24.0)
    assert tied.probe_spread_detected is False
    assert tied.degraded is False

    # Canopy BLE battery dies -> seamless degraded fallback to lower probe.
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
    assert fallback.active_sensor_ids == ("lower",)
    assert fallback.unavailable_sensor_ids == ("canopy",)
    assert fallback.degraded is True


@pytest.mark.parametrize(
    ("samples", "expected_thermal"),
    [
        # CANOPY wins over hotter UPPER/CONTROLLER_PROBE/LOWER and picks max among canopy probes.
        (
            [
                SensorSample("c1", 24.0, placement=SensorPlacement.CANOPY),
                SensorSample("c2", 27.5, placement=SensorPlacement.CANOPY),
                SensorSample("u1", 32.0, placement=SensorPlacement.UPPER),
                SensorSample("ctrl", 30.0, placement=SensorPlacement.CONTROLLER_PROBE),
                SensorSample("l1", 21.0, placement=SensorPlacement.LOWER),
            ],
            27.5,
        ),
        # Without CANOPY, UPPER beats CONTROLLER_PROBE and LOWER (max of UPPER).
        (
            [
                SensorSample("u1", 28.0, placement=SensorPlacement.UPPER),
                SensorSample("u2", 29.4, placement=SensorPlacement.UPPER),
                SensorSample("ctrl", 31.0, placement=SensorPlacement.CONTROLLER_PROBE),
                SensorSample("l1", 22.0, placement=SensorPlacement.LOWER),
            ],
            29.4,
        ),
        # Without CANOPY or UPPER, CONTROLLER_PROBE beats LOWER (max of CONTROLLER_PROBE).
        (
            [
                SensorSample("ctrl1", 25.0, placement=SensorPlacement.CONTROLLER_PROBE),
                SensorSample("ctrl2", 26.2, placement=SensorPlacement.CONTROLLER_PROBE),
                SensorSample("l1", 29.0, placement=SensorPlacement.LOWER),
            ],
            26.2,
        ),
        # With only LOWER remaining, takes max of LOWER.
        (
            [
                SensorSample("l1", 21.5, placement=SensorPlacement.LOWER),
                SensorSample("l2", 23.1, placement=SensorPlacement.LOWER),
            ],
            23.1,
        ),
    ],
)
def test_thermal_channel_fallback_precedence_and_max_selection(
    samples: list[SensorSample],
    expected_thermal: float,
) -> None:
    """Thermal safety channel follows CANOPY > UPPER > CONTROLLER_PROBE > LOWER and takes max."""
    result = fuse_sensor_samples(samples, min_valid=-40.0, max_valid=70.0)
    assert result.thermal_value == pytest.approx(expected_thermal)


def test_mold_channel_primary_pool_polarity_and_fallback() -> None:
    """Mold channel prioritizes CANOPY+LOWER extremes and falls back cleanly when absent."""
    # Primary pool (CANOPY + LOWER) ignores extreme UPPER and CONTROLLER_PROBE readings.
    primary_samples = [
        SensorSample("upper", 15.0, placement=SensorPlacement.UPPER),
        SensorSample("ctrl", 35.0, placement=SensorPlacement.CONTROLLER_PROBE),
        SensorSample("canopy", 25.5, placement=SensorPlacement.CANOPY),
        SensorSample("lower", 21.8, placement=SensorPlacement.LOWER),
    ]
    mold_high = fuse_sensor_samples(
        primary_samples,
        min_valid=-40.0,
        max_valid=70.0,
        mold_worst_case_high=True,
    )
    mold_low = fuse_sensor_samples(
        primary_samples,
        min_valid=-40.0,
        max_valid=70.0,
        mold_worst_case_high=False,
    )
    assert mold_high.mold_value == pytest.approx(25.5)
    assert mold_low.mold_value == pytest.approx(21.8)

    # Without CANOPY or LOWER, mold channel falls back to the remaining control probes.
    fallback_samples = [
        SensorSample("upper", 28.4, placement=SensorPlacement.UPPER),
        SensorSample("ctrl", 24.6, placement=SensorPlacement.CONTROLLER_PROBE),
    ]
    fallback_high = fuse_sensor_samples(
        fallback_samples,
        min_valid=-40.0,
        max_valid=70.0,
        mold_worst_case_high=True,
    )
    fallback_low = fuse_sensor_samples(
        fallback_samples,
        min_valid=-40.0,
        max_valid=70.0,
        mold_worst_case_high=False,
    )
    assert fallback_high.mold_value == pytest.approx(28.4)
    assert fallback_low.mold_value == pytest.approx(24.6)


def test_vertical_stratification_precedence_averaging_and_helper() -> None:
    """Verify vertical tier selection, per-stratum averaging, and is_zone_stratified bounds."""
    # 1) UPPER + LOWER takes precedence over CANOPY and averages multiple probes per stratum.
    upper_lower = fuse_sensor_samples(
        [
            SensorSample("u1", 26.0, placement=SensorPlacement.UPPER),
            SensorSample("u2", 26.0, placement=SensorPlacement.UPPER),
            SensorSample("u3", 27.0, placement=SensorPlacement.UPPER),
            SensorSample("c1", 25.0, placement=SensorPlacement.CANOPY),
            SensorSample("l1", 21.5, placement=SensorPlacement.LOWER),
            SensorSample("l2", 22.5, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert upper_lower.top_value == pytest.approx(26.333)
    assert upper_lower.bottom_value == pytest.approx(22.0)
    assert upper_lower.stratification_delta == pytest.approx(4.33)

    # 2) CANOPY + LOWER when UPPER is absent.
    canopy_lower = fuse_sensor_samples(
        [
            SensorSample("c1", 25.5, placement=SensorPlacement.CANOPY),
            SensorSample("l1", 22.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert canopy_lower.top_value == pytest.approx(25.5)
    assert canopy_lower.bottom_value == pytest.approx(22.0)
    assert canopy_lower.stratification_delta == pytest.approx(3.5)

    # 3) UPPER + CANOPY when LOWER is absent.
    upper_canopy = fuse_sensor_samples(
        [
            SensorSample("u1", 28.5, placement=SensorPlacement.UPPER),
            SensorSample("c1", 25.0, placement=SensorPlacement.CANOPY),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert upper_canopy.top_value == pytest.approx(28.5)
    assert upper_canopy.bottom_value == pytest.approx(25.0)
    assert upper_canopy.stratification_delta == pytest.approx(3.5)

    # 4) No vertical pair (CANOPY + CONTROLLER_PROBE only) yields None.
    no_pair = fuse_sensor_samples(
        [
            SensorSample("c1", 25.0, placement=SensorPlacement.CANOPY),
            SensorSample("ctrl", 26.0, placement=SensorPlacement.CONTROLLER_PROBE),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert no_pair.top_value is None
    assert no_pair.bottom_value is None
    assert no_pair.stratification_delta is None

    # 5) is_zone_stratified: strict > threshold, abs(negative), non-finite rejection, custom limits.
    def _env(temp_delta: float | None, rh_delta: float | None) -> ZoneEnvironment:
        return ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=25.0,
            relative_humidity_pct=55.0,
            stratification_temp_delta_c=temp_delta,
            stratification_rh_delta_pct=rh_delta,
        )

    assert is_zone_stratified(_env(None, None)) is False
    assert is_zone_stratified(_env(3.0, 10.0)) is False
    assert is_zone_stratified(_env(-3.0, -10.0)) is False
    assert is_zone_stratified(_env(3.01, None)) is True
    assert is_zone_stratified(_env(-3.1, math.nan)) is True
    assert is_zone_stratified(_env(None, -10.1)) is True
    assert is_zone_stratified(_env(math.inf, math.nan)) is False
    assert is_zone_stratified(_env(-math.inf, math.inf)) is False
    assert is_zone_stratified(_env(2.0, 6.0), temp_threshold_c=1.5, rh_threshold_pct=15.0) is True
    assert is_zone_stratified(_env(2.0, 6.0), temp_threshold_c=2.5, rh_threshold_pct=5.0) is True


def test_median_outlier_rejection_bimodal_split_and_two_probe_spread() -> None:
    """Reject median outliers for N >= 3, preserve bimodal splits, and flag 2-probe spread."""
    # 3 probes: single probe sitting on a hot LED fixture is rejected.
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
    assert result.probe_spread_detected is False
    assert result.degraded is True

    # 4 co-located probes with a single outlier reject only the outlier.
    four_with_one_bad = fuse_sensor_samples(
        [
            SensorSample("c1", 24.0),
            SensorSample("c2", 24.4),
            SensorSample("c3", 24.8),
            SensorSample("c_hot", 33.0),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert four_with_one_bad.value == pytest.approx(24.4)
    assert four_with_one_bad.active_sensor_ids == ("c1", "c2", "c3")
    assert four_with_one_bad.rejected_outlier_ids == ("c_hot",)
    assert four_with_one_bad.probe_spread_detected is False
    assert four_with_one_bad.degraded is True

    # Bimodal 2-vs-2 split around median keeps all probes rather than blinding, flagging spread.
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
    assert bimodal.active_sensor_ids == ("a1", "a2", "b1", "b2")
    assert bimodal.rejected_outlier_ids == ()
    assert bimodal.probe_spread_detected is True
    assert bimodal.degraded is True

    # 2-probe co-located spread: within threshold is clean; beyond threshold flags spread.
    ok_pair = fuse_sensor_samples(
        [
            SensorSample("canopy_a", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_b", 28.0, placement=SensorPlacement.CANOPY),
        ],
        strategy=FusionStrategy.AVERAGE,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert ok_pair.value == pytest.approx(26.0)
    assert ok_pair.probe_spread_detected is False
    assert ok_pair.degraded is False

    spread_pair = fuse_sensor_samples(
        [
            SensorSample("canopy_a", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_b", 31.0, placement=SensorPlacement.CANOPY),
        ],
        strategy=FusionStrategy.AVERAGE,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert spread_pair.value == pytest.approx(27.5)
    assert spread_pair.active_sensor_ids == ("canopy_a", "canopy_b")
    assert spread_pair.probe_spread_detected is True
    assert spread_pair.degraded is True

    # One stale probe falls back seamlessly to the remaining live probe.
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

    # Non-positive or non-finite max_outlier_deviation skips statistical filtering cleanly.
    for disabled_dev in (None, 0.0, -2.0, math.nan, math.inf):
        unfiltered = fuse_sensor_samples(
            [
                SensorSample("c1", 20.0, placement=SensorPlacement.CANOPY),
                SensorSample("c2", 35.0, placement=SensorPlacement.CANOPY),
            ],
            min_valid=-40.0,
            max_valid=70.0,
            max_outlier_deviation=disabled_dev,
        )
        assert unfiltered.value == pytest.approx(27.5)
        assert unfiltered.probe_spread_detected is False
        assert unfiltered.degraded is False


def test_placement_aware_outlier_rejection_preserves_vertical_stratification() -> None:
    """Tight thresholds apply within co-located placements; cross-stratum uses coarse bounds."""
    # 1) 3-probe vertical RH/temp setup: genuine humid lower hotspot survives and populates channels.
    env_rh, temp_res, rh_res = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("upper_t", 30.5, placement=SensorPlacement.UPPER),
                SensorSample("canopy_t", 25.5, placement=SensorPlacement.CANOPY),
                SensorSample("lower_t", 22.0, placement=SensorPlacement.LOWER),
            ],
            humidity_samples=[
                SensorSample("upper_rh", 44.0, placement=SensorPlacement.UPPER),
                SensorSample("canopy_rh", 48.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_rh", 65.0, placement=SensorPlacement.LOWER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    assert temp_res.rejected_outlier_ids == ()
    assert temp_res.degraded is False
    assert rh_res.rejected_outlier_ids == ()
    assert rh_res.degraded is False
    assert env_rh.mold_relative_humidity_pct == pytest.approx(65.0)
    assert env_rh.mold_temperature_c == pytest.approx(22.0)
    assert env_rh.stratification_rh_delta_pct == pytest.approx(-21.0)
    assert env_rh.thermal_temperature_c == pytest.approx(25.5)
    assert env_rh.stratification_temp_delta_c == pytest.approx(8.5)

    # 2) 2-probe vertical stratification (4.5 C temp, 14% RH) must not trigger false drift alarm.
    strat_temp = fuse_sensor_samples(
        [
            SensorSample("canopy", 26.5, placement=SensorPlacement.CANOPY),
            SensorSample("lower", 22.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert strat_temp.probe_spread_detected is False
    assert strat_temp.degraded is False

    strat_rh = fuse_sensor_samples(
        [
            SensorSample("canopy", 48.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower", 62.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=1.0,
        max_valid=100.0,
        max_outlier_deviation=12.0,
    )
    assert strat_rh.probe_spread_detected is False
    assert strat_rh.degraded is False

    # 3) Gross cross-stratum fault (12 C > 10 C default 2.5x) flags probe_spread_detected;
    #    explicit positive cross bound overrides 2.5x while non-positive/non-finite falls back.
    gross_samples = [
        SensorSample("canopy", 24.0, placement=SensorPlacement.CANOPY),
        SensorSample("lower", 36.0, placement=SensorPlacement.LOWER),
    ]
    custom_wide = fuse_sensor_samples(
        gross_samples,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
        cross_placement_max_outlier_deviation=15.0,
    )
    assert custom_wide.probe_spread_detected is False
    assert custom_wide.degraded is False

    for fallback_cross in (None, 0.0, -5.0, math.nan, math.inf):
        gross_cross = fuse_sensor_samples(
            gross_samples,
            min_valid=-40.0,
            max_valid=70.0,
            max_outlier_deviation=4.0,
            cross_placement_max_outlier_deviation=fallback_cross,
        )
        assert gross_cross.probe_spread_detected is True
        assert gross_cross.degraded is True

    # 4) Co-located redundancy: 3 canopy probes drop drifted 30.5 C probe tightly (> 4 C),
    #    while preserving a valid cooler lower probe (21.0 C).
    mixed_group = fuse_sensor_samples(
        [
            SensorSample("canopy_1", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_2", 24.5, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_bad", 30.5, placement=SensorPlacement.CANOPY),
            SensorSample("lower_1", 21.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert mixed_group.rejected_outlier_ids == ("canopy_bad",)
    assert mixed_group.active_sensor_ids == ("canopy_1", "canopy_2", "lower_1")
    assert mixed_group.probe_spread_detected is False
    assert mixed_group.degraded is True

    # 5) Bimodal cross-stratum split (2 vs 2 beyond coarse bound) keeps all probes rather than blinding.
    bimodal_cross = fuse_sensor_samples(
        [
            SensorSample("upper_1", 40.0, placement=SensorPlacement.UPPER),
            SensorSample("upper_2", 40.0, placement=SensorPlacement.UPPER),
            SensorSample("lower_1", 15.0, placement=SensorPlacement.LOWER),
            SensorSample("lower_2", 15.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert bimodal_cross.rejected_outlier_ids == ()
    assert bimodal_cross.value == pytest.approx(27.5)
    assert bimodal_cross.probe_spread_detected is True
    assert bimodal_cross.degraded is True


def test_cross_stratum_eviction_clears_resolved_spread_and_preserves_unresolved_spread() -> None:
    """Rejecting a cross-stratum outlier clears resolved co-located spread without masking others."""
    # Canopy pair has a 14 C co-located spread, but the cross-stratum pass identifies
    # canopy_hot (38 C) as a gross outlier using lower_1 (23 C). Healthy survivors (24 C, 23 C)
    # must not be blamed.
    resolved = fuse_sensor_samples(
        [
            SensorSample("canopy_ok", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_hot", 38.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_1", 23.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert resolved.rejected_outlier_ids == ("canopy_hot",)
    assert resolved.active_sensor_ids == ("canopy_ok", "lower_1")
    assert resolved.probe_spread_detected is False
    assert resolved.degraded is True

    # Another placement group still has a 2-probe co-located spread after cross-stratum eviction.
    other_group_spread = fuse_sensor_samples(
        [
            SensorSample("canopy_ok", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_hot", 38.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_a", 21.0, placement=SensorPlacement.LOWER),
            SensorSample("lower_b", 26.5, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert other_group_spread.rejected_outlier_ids == ("canopy_hot",)
    assert other_group_spread.probe_spread_detected is True
    assert other_group_spread.degraded is True

    # Same placement group still has a tight co-located outlier among >= 3 survivors after
    # cross-stratum eviction (40 C evicted > 12 C; remaining canopy [20, 20, 31] still disagrees > 4 C).
    same_group_residual_outlier = fuse_sensor_samples(
        [
            SensorSample("canopy_1", 20.0, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_2", 20.0, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_3", 31.0, placement=SensorPlacement.CANOPY),
            SensorSample("canopy_4", 40.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_1", 20.0, placement=SensorPlacement.LOWER),
            SensorSample("lower_2", 20.0, placement=SensorPlacement.LOWER),
            SensorSample("lower_3", 20.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
        cross_placement_max_outlier_deviation=12.0,
    )
    assert same_group_residual_outlier.rejected_outlier_ids == ("canopy_4",)
    assert same_group_residual_outlier.active_sensor_ids == (
        "canopy_1",
        "canopy_2",
        "canopy_3",
        "lower_1",
        "lower_2",
        "lower_3",
    )
    assert same_group_residual_outlier.probe_spread_detected is True
    assert same_group_residual_outlier.degraded is True


def test_float_precision_canonical_zeros_and_deterministic_ordering() -> None:
    """Cover IEEE-754 threshold boundaries, canonical +0.0, ordering, and permutation invariance."""
    # 19.1 - 15.1 == 4.000000000000002 in IEEE-754 float64; exact 4.0 C boundary must not trip.
    exact_temp_pair = fuse_sensor_samples(
        [
            SensorSample("c1", 15.1, placement=SensorPlacement.CANOPY),
            SensorSample("c2", 19.1, placement=SensorPlacement.CANOPY),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert exact_temp_pair.probe_spread_detected is False
    assert exact_temp_pair.degraded is False

    # 42.2 - 30.2 == 12.000000000000004 in float64; exact 12.0% boundary must keep all 3 probes.
    exact_rh_triplet = fuse_sensor_samples(
        [
            SensorSample("h1", 30.2, placement=SensorPlacement.CANOPY),
            SensorSample("h2", 42.2, placement=SensorPlacement.CANOPY),
            SensorSample("h3", 42.2, placement=SensorPlacement.CANOPY),
        ],
        min_valid=1.0,
        max_valid=100.0,
        max_outlier_deviation=12.0,
    )
    assert exact_rh_triplet.rejected_outlier_ids == ()
    assert exact_rh_triplet.degraded is False

    # Negative-zero values and deltas normalize to canonical +0.0 across every numeric output.
    near_zero = fuse_sensor_samples(
        [
            SensorSample("u", -0.0001, placement=SensorPlacement.UPPER),
            SensorSample("l", -0.0001, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    for field_val in (
        near_zero.value,
        near_zero.min_value,
        near_zero.max_value,
        near_zero.top_value,
        near_zero.bottom_value,
        near_zero.stratification_delta,
        near_zero.thermal_value,
        near_zero.mold_value,
    ):
        assert field_val == 0.0
        assert math.copysign(1.0, field_val) == 1.0

    tiny_negative_delta = fuse_sensor_samples(
        [
            SensorSample("u", 24.999, placement=SensorPlacement.UPPER),
            SensorSample("l", 25.000, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert tiny_negative_delta.stratification_delta == 0.0
    assert math.copysign(1.0, tiny_negative_delta.stratification_delta) == 1.0

    # Rejected outlier IDs preserve deterministic order (bounds rejects first, then statistical
    # rejects in original input order across placement groups).
    multi_group = fuse_sensor_samples(
        [
            SensorSample("canopy_1", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_bad", 35.0, placement=SensorPlacement.LOWER),
            SensorSample("bounds_bad", 99.0, placement=SensorPlacement.UPPER),
            SensorSample("canopy_bad", 36.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_1", 22.0, placement=SensorPlacement.LOWER),
            SensorSample("lower_2", 22.5, placement=SensorPlacement.LOWER),
            SensorSample("canopy_2", 24.2, placement=SensorPlacement.CANOPY),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert multi_group.rejected_outlier_ids == ("bounds_bad", "lower_bad", "canopy_bad")
    assert multi_group.active_sensor_ids == ("canopy_1", "lower_1", "lower_2", "canopy_2")

    # Numeric outputs are permutation-invariant across input orderings.
    ordered = [
        SensorSample("upper_1", 28.5, placement=SensorPlacement.UPPER),
        SensorSample("canopy_1", 25.0, placement=SensorPlacement.CANOPY),
        SensorSample("ctrl_1", 26.0, placement=SensorPlacement.CONTROLLER_PROBE),
        SensorSample("mon_1", 45.0, placement=SensorPlacement.MONITOR_ONLY),
    ]
    res_fwd = fuse_sensor_samples(
        ordered,
        strategy=FusionStrategy.CANOPY_PRIORITY,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    res_rev = fuse_sensor_samples(
        list(reversed(ordered)),
        strategy=FusionStrategy.CANOPY_PRIORITY,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    # (28.5*1.0 + 25.0*3.0 + 26.0*1.5) / 5.5 = 142.5 / 5.5 = 25.909
    assert res_fwd.value == res_rev.value == pytest.approx(25.909)
    assert res_fwd.min_value == res_rev.min_value == pytest.approx(25.0)
    assert res_fwd.max_value == res_rev.max_value == pytest.approx(28.5)
    assert res_fwd.thermal_value == res_rev.thermal_value == pytest.approx(25.0)
    assert res_fwd.mold_value == res_rev.mold_value == pytest.approx(25.0)
    assert res_fwd.stratification_delta == res_rev.stratification_delta == pytest.approx(3.5)
    assert res_fwd.monitor_only_sensor_ids == ("mon_1",)
    assert res_rev.monitor_only_sensor_ids == ("mon_1",)
    assert res_fwd.degraded is False
    assert res_rev.degraded is False


def test_fuse_zone_environment_leaf_temp_aux_sanitization_and_flags() -> None:
    """Verify zone leaf-temp resolution, IR fusion/fallback, aux sanitization, and status flags."""
    opened_at = datetime(2026, 4, 1, 12, 0, tzinfo=UTC)

    # Growbox with multi-probe IR uses CANOPY_PRIORITY fusion and preserves contact/leak metadata.
    tent_env, temp_res, rh_res = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[SensorSample("t1", 25.0, SensorPlacement.CANOPY)],
            humidity_samples=[SensorSample("h1", 58.0, SensorPlacement.CANOPY)],
            ir_leaf_samples=[
                SensorSample("ir_canopy", 23.0, SensorPlacement.CANOPY),
                SensorSample("ir_lower", 25.0, SensorPlacement.LOWER),
            ],
            is_lights_on=True,
            co2_ppm=620.0,
            ppfd_umol=780.0,
            contact_open=True,
            contact_open_since_utc=opened_at,
            contact_configured=True,
            leak_detected=True,
        )
    )
    assert temp_res.degraded is False
    assert rh_res.degraded is False
    assert tent_env.temperature_c == pytest.approx(25.0)
    assert tent_env.relative_humidity_pct == pytest.approx(58.0)
    # IR CANOPY_PRIORITY: (23.0 * 3.0 + 25.0 * 1.0) / 4.0 = 23.5 °C
    assert tent_env.leaf_temperature_c == pytest.approx(23.5)
    assert tent_env.co2_ppm == pytest.approx(620.0)
    assert tent_env.ppfd_umol == pytest.approx(780.0)
    assert tent_env.contact_open is True
    assert tent_env.contact_open_since_utc == opened_at
    assert tent_env.contact_configured is True
    assert tent_env.leak_detected is True

    # Mis-aimed IR probe is clamped around air temperature; offline IR falls back to stomatal model.
    clamped_ir, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[SensorSample("t1", 25.0, SensorPlacement.CANOPY)],
            humidity_samples=[SensorSample("h1", 58.0, SensorPlacement.CANOPY)],
            ir_leaf_samples=[SensorSample("ir_led", 40.0, SensorPlacement.CANOPY)],
            is_lights_on=True,
        ),
        config=FusionConfig(ir_clamp_delta_c=5.0),
    )
    assert clamped_ir.leaf_temperature_c == pytest.approx(30.0)

    offline_ir, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[SensorSample("t1", 25.0, SensorPlacement.CANOPY)],
            humidity_samples=[SensorSample("h1", 58.0, SensorPlacement.CANOPY)],
            ir_leaf_samples=[SensorSample("ir_dead", None, is_available=False)],
            is_lights_on=True,
        )
    )
    assert offline_ir.leaf_temperature_c == pytest.approx(23.5)

    # Stomatal model: day steady (-1.5 C), night steady (0.0 C), and mid-ramp transition (-0.75 C).
    day_tent, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[SensorSample("t1", 25.0, SensorPlacement.CANOPY)],
            humidity_samples=[SensorSample("h1", 58.0, SensorPlacement.CANOPY)],
            is_lights_on=True,
        )
    )
    assert day_tent.leaf_temperature_c == pytest.approx(23.5)

    night_tent, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[SensorSample("t1", 21.0, SensorPlacement.CANOPY)],
            humidity_samples=[SensorSample("h1", 58.0, SensorPlacement.CANOPY)],
            is_lights_on=False,
        )
    )
    assert night_tent.leaf_temperature_c == pytest.approx(21.0)

    mid_ramp_tent, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[SensorSample("t1", 21.0, SensorPlacement.CANOPY)],
            humidity_samples=[SensorSample("h1", 58.0, SensorPlacement.CANOPY)],
            is_lights_on=False,
            minutes_since_light_transition=7.5,
        ),
        config=FusionConfig(stomatal_ramp_minutes=15.0),
    )
    assert mid_ramp_tent.leaf_temperature_c == pytest.approx(20.25)

    # Non-growbox zones leave leaf_temperature_c unset; closed contact clears contact_open_since_utc.
    for non_growbox_zone in (ZoneKind.LUNG_ROOM, ZoneKind.OUTDOOR):
        zone_env, _, _ = fuse_zone_environment(
            ZoneFusionInputs(
                zone=non_growbox_zone,
                temperature_samples=[SensorSample("rt1", 21.0)],
                humidity_samples=[SensorSample("rh1", 49.0)],
                ir_leaf_samples=[SensorSample("ir1", 20.0)],
                contact_open=False,
                contact_open_since_utc=opened_at,
            )
        )
        assert zone_env.zone is non_growbox_zone
        assert zone_env.leaf_temperature_c is None
        assert zone_env.contact_open is False
        assert zone_env.contact_open_since_utc is None

    # Offline temperature sensor yields leaf_temperature_c = None safely.
    dead_tent, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[SensorSample("t1", None, is_available=False)],
            humidity_samples=[SensorSample("h1", 55.0)],
        )
    )
    assert dead_tent.temperature_c is None
    assert dead_tent.leaf_temperature_c is None

    # Non-finite or negative CO2 / PPFD are sanitized to None, while 0.0 is preserved.
    for bad_co2, bad_ppfd in ((-10.0, math.nan), (math.inf, -math.inf)):
        bad_aux, _, _ = fuse_zone_environment(
            ZoneFusionInputs(
                zone=ZoneKind.GROWBOX,
                temperature_samples=[SensorSample("t1", 25.0)],
                humidity_samples=[SensorSample("h1", 55.0)],
                co2_ppm=bad_co2,
                ppfd_umol=bad_ppfd,
            )
        )
        assert bad_aux.co2_ppm is None
        assert bad_aux.ppfd_umol is None

    zero_aux, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[SensorSample("t1", 25.0)],
            humidity_samples=[SensorSample("h1", 55.0)],
            co2_ppm=0.0,
            ppfd_umol=0.0,
        )
    )
    assert zero_aux.co2_ppm == 0.0
    assert zero_aux.ppfd_umol == 0.0

    # WORST_CASE takes upper temp/RH extremes while mold_temperature_c still tracks coldest spot.
    worst_env, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 26.5, placement=SensorPlacement.CANOPY),
                SensorSample("lower_t", 22.0, placement=SensorPlacement.LOWER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 48.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_rh", 62.0, placement=SensorPlacement.LOWER),
            ],
        ),
        config=FusionConfig(strategy=FusionStrategy.WORST_CASE),
    )
    assert worst_env.temperature_c == pytest.approx(26.5)
    assert worst_env.relative_humidity_pct == pytest.approx(62.0)
    assert worst_env.mold_temperature_c == pytest.approx(22.0)
    assert worst_env.mold_relative_humidity_pct == pytest.approx(62.0)
