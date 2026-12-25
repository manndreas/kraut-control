"""Deterministic tests for multi-sensor fusion, outlier rejection, and fallback."""

from __future__ import annotations

import math

import pytest

from custom_components.kraut_control.engine import (
    FusionStrategy,
    SensorPlacement,
    SensorSample,
    ZoneEnvironment,
    ZoneKind,
    fuse_sensor_samples,
    fuse_zone_environment,
)
from custom_components.kraut_control.engine.fusion import is_zone_stratified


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
    assert bimodal.probe_spread_detected is True
    assert bimodal.degraded is True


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


def test_two_probe_spread_and_stale_sensor_isolation() -> None:
    """Flag 2-probe spread > max_outlier_deviation and isolate stale probes."""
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

    # Beyond co-located threshold (7.0 C > 4.0 C): keep fused reading, flag degraded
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


def test_placement_aware_outlier_rejection_preserves_vertical_stratification() -> None:
    """Tight thresholds apply within co-located placements; cross-stratum uses coarse bounds."""
    # 1) 3-probe vertical RH setup: genuine humid lower botrytis hotspot (65% vs 48%/44%) survives.
    env_rh, _, rh_res = fuse_zone_environment(
        ZoneKind.GROWBOX,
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
        strategy=FusionStrategy.AVERAGE,
        is_lights_on=True,
    )
    assert rh_res.rejected_outlier_ids == ()
    assert rh_res.degraded is False
    assert env_rh.mold_relative_humidity_pct == pytest.approx(65.0)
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

    # 3) Gross cross-stratum fault (12 C > 10 C) still flags probe_spread_detected.
    gross_cross = fuse_sensor_samples(
        [
            SensorSample("canopy", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower", 36.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert gross_cross.probe_spread_detected is True
    assert gross_cross.degraded is True

    # 4) Co-located redundancy: 3 canopy probes drop the drifted 30.5 C probe tightly (> 4 C),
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

    # If another placement group still has co-located spread after cross-stratum eviction, keep it.
    still_spread = fuse_sensor_samples(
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
    assert still_spread.rejected_outlier_ids == ("canopy_hot",)
    assert still_spread.probe_spread_detected is True
    assert still_spread.degraded is True


def test_float_precision_nonfinite_inputs_and_deterministic_ordering() -> None:
    """Cover IEEE-754 threshold boundaries, Inf/NaN bounds, sanitization, and canonical zeros."""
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

    # Non-finite values (+/-Inf) are classified unavailable; NaN bounds fail closed safely.
    inf_res = fuse_sensor_samples(
        [
            SensorSample("pos_inf", math.inf),
            SensorSample("neg_inf", -math.inf),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert inf_res.value is None
    assert inf_res.unavailable_sensor_ids == ("pos_inf", "neg_inf")

    nan_bound = fuse_sensor_samples(
        [SensorSample("ok", 25.0)],
        min_valid=math.nan,
        max_valid=70.0,
    )
    assert nan_bound.value is None
    assert nan_bound.rejected_outlier_ids == ("ok",)

    # Non-finite max_outlier_deviation skips statistical filtering cleanly; Inf cross bound
    # falls back to 2.5x factor.
    inf_dev = fuse_sensor_samples(
        [
            SensorSample("c1", 20.0, placement=SensorPlacement.CANOPY),
            SensorSample("c2", 35.0, placement=SensorPlacement.CANOPY),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=math.inf,
    )
    assert inf_dev.probe_spread_detected is False
    assert inf_dev.degraded is False

    inf_cross = fuse_sensor_samples(
        [
            SensorSample("c1", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("l1", 36.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
        cross_placement_max_outlier_deviation=math.inf,
    )
    assert inf_cross.probe_spread_detected is True

    # Negative-zero stratification delta normalizes to canonical +0.0.
    near_zero = fuse_sensor_samples(
        [
            SensorSample("u", 24.999, placement=SensorPlacement.UPPER),
            SensorSample("l", 25.000, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert near_zero.stratification_delta == 0.0
    assert math.copysign(1.0, near_zero.stratification_delta) == 1.0

    # Rejected outlier IDs preserve deterministic original input order across placement groups.
    multi_group = fuse_sensor_samples(
        [
            SensorSample("canopy_1", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_bad", 35.0, placement=SensorPlacement.LOWER),
            SensorSample("canopy_bad", 36.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_1", 22.0, placement=SensorPlacement.LOWER),
            SensorSample("lower_2", 22.5, placement=SensorPlacement.LOWER),
            SensorSample("canopy_2", 24.2, placement=SensorPlacement.CANOPY),
        ],
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert multi_group.rejected_outlier_ids == ("lower_bad", "canopy_bad")
    assert multi_group.active_sensor_ids == ("canopy_1", "lower_1", "lower_2", "canopy_2")

    # Non-finite or negative CO2 / PPFD are sanitized to None, while 0.0 is preserved.
    bad_aux_env, _, _ = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[SensorSample("t1", 25.0)],
        humidity_samples=[SensorSample("h1", 55.0)],
        co2_ppm=-10.0,
        ppfd_umol=math.nan,
    )
    assert bad_aux_env.co2_ppm is None
    assert bad_aux_env.ppfd_umol is None

    zero_aux_env, _, _ = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[SensorSample("t1", 25.0)],
        humidity_samples=[SensorSample("h1", 55.0)],
        co2_ppm=0.0,
        ppfd_umol=0.0,
    )
    assert zero_aux_env.co2_ppm == 0.0
    assert zero_aux_env.ppfd_umol == 0.0

    # is_zone_stratified rejects non-finite deltas.
    inf_strat_env = ZoneEnvironment(
        zone=ZoneKind.GROWBOX,
        temperature_c=25.0,
        relative_humidity_pct=55.0,
        stratification_temp_delta_c=math.inf,
        stratification_rh_delta_pct=math.nan,
    )
    assert is_zone_stratified(inf_strat_env) is False

    # Numeric outputs are permutation-invariant across input orderings, and monitor_only stays isolated.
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
    assert res_fwd.value == res_rev.value
    assert res_fwd.thermal_value == res_rev.thermal_value == pytest.approx(25.0)
    assert res_fwd.mold_value == res_rev.mold_value == pytest.approx(25.0)
    assert res_fwd.stratification_delta == res_rev.stratification_delta == pytest.approx(3.5)
    assert res_fwd.monitor_only_sensor_ids == ("mon_1",)
    assert res_fwd.degraded is False
