"""Tests for sensor placement, per-channel safety fusion, and vertical stratification."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Final, cast

import pytest
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.setup import evaluate_setup_advisor
from custom_components.kraut_control.const import (
    CONF_FUSION_STRATEGY,
    CONF_HUMIDITY_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    DEFAULT_THERMAL_DIM_START_TEMP_C,
    STORAGE_MINOR_VERSION,
)
from custom_components.kraut_control.coordinator import GrowboxCoordinatorData
from custom_components.kraut_control.coordinator.faults import collect_device_fault_details
from custom_components.kraut_control.coordinator.read_models import assess_growbox_mold
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    FusionConfig,
    FusionStrategy,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    SensorPlacement,
    SensorSample,
    TickResult,
    ZoneFusionInputs,
    ZoneKind,
    evaluate_tick,
    fuse_sensor_samples,
    fuse_zone_environment,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.fusion import is_zone_stratified
from custom_components.kraut_control.engine.models import UnmetDemandCounters
from custom_components.kraut_control.flows.options_schemas import (
    build_options_sensor_placements_schema,
    build_sensor_placement_groups,
)
from custom_components.kraut_control.frontend.widgets.actuators import (
    build_actuator_overview_response,
)
from custom_components.kraut_control.frontend.widgets.climate import (
    _resolve_channel_stratification,
    _resolve_vertical_tier_values,
    build_climate_targets_response,
)
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.persistence.codec import (
    deserialize_stored_state,
    serialize_stored_state,
)
from custom_components.kraut_control.persistence.store import StoredGrowboxState
from custom_components.kraut_control.repairs.flows import _mutate_entity_in_mapping
from custom_components.kraut_control.telemetry import (
    fuse_growbox_raw_inputs,
    read_growbox_raw_inputs,
    resolve_sensor_placement,
)

from ._helpers import make_growbox_entry, make_tick

_NOW: Final = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _command_for(result: TickResult, role: ActuatorRole) -> ActuatorCommand:
    """Return the unique command for ``role`` in ``result``."""
    matches = [cmd for cmd in result.commands if cmd.role is role]
    assert len(matches) == 1, f"Expected 1 command for {role}, got {matches!r}"
    return matches[0]


def test_sensor_placement_enum_and_monitor_only_isolation() -> None:
    """Verify retired AMBIENT, monitor_only isolation, and all-monitor-only degradation."""
    assert not hasattr(SensorPlacement, "AMBIENT")
    assert [p.value for p in SensorPlacement] == [
        "canopy",
        "upper",
        "lower",
        "controller_probe",
        "monitor_only",
    ]

    # Monitor-only probes are isolated before staleness, availability, bounds, and outlier checks.
    res = fuse_sensor_samples(
        [
            SensorSample("canopy_t", 25.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_t", 24.0, placement=SensorPlacement.LOWER),
            SensorSample("jar_t", 42.0, placement=SensorPlacement.MONITOR_ONLY),
            SensorSample("oob_mon", 999.0, placement=SensorPlacement.MONITOR_ONLY),
            SensorSample(
                "stale_mon",
                25.0,
                placement=SensorPlacement.MONITOR_ONLY,
                is_stale=True,
            ),
            SensorSample(
                "dead_mon",
                None,
                placement=SensorPlacement.MONITOR_ONLY,
                is_available=False,
            ),
        ],
        strategy=FusionStrategy.AVERAGE,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert res.value == pytest.approx(24.5)
    assert res.active_sensor_ids == ("canopy_t", "lower_t")
    assert res.monitor_only_sensor_ids == ("jar_t", "oob_mon", "stale_mon", "dead_mon")
    assert res.rejected_outlier_ids == ()
    assert res.unavailable_sensor_ids == ()
    assert res.stale_sensor_ids == ()
    assert res.probe_spread_detected is False
    assert res.degraded is False
    assert res.min_value == pytest.approx(24.0)
    assert res.max_value == pytest.approx(25.0)
    assert res.thermal_value == pytest.approx(25.0)
    assert res.mold_value == pytest.approx(25.0)
    assert res.stratification_delta == pytest.approx(1.0)

    # All monitor-only probes -> no control probes -> degraded with value=None
    only_mon = fuse_sensor_samples(
        [SensorSample("mon_1", 25.0, placement=SensorPlacement.MONITOR_ONLY)],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert only_mon.value is None
    assert only_mon.active_sensor_ids == ()
    assert only_mon.thermal_value is None
    assert only_mon.mold_value is None
    assert only_mon.stratification_delta is None
    assert only_mon.degraded is True
    assert only_mon.monitor_only_sensor_ids == ("mon_1",)


def test_per_channel_thermal_mold_and_placement_aware_outliers() -> None:
    """Verify isolated thermal/mold channels, cross-stratum tolerance, and outlier rejection."""
    # Canopy present -> thermal uses canopy (26.0), NOT hot upper probe (34.0)
    # Mold uses worst-case across canopy + lower (min temp 22.0, max RH 63.0)
    env, temp_res, rh_res = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 26.0, placement=SensorPlacement.CANOPY),
                SensorSample("upper_t", 34.0, placement=SensorPlacement.UPPER),
                SensorSample("lower_t", 22.0, placement=SensorPlacement.LOWER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 52.0, placement=SensorPlacement.CANOPY),
                SensorSample("upper_rh", 44.0, placement=SensorPlacement.UPPER),
                SensorSample("lower_rh", 63.0, placement=SensorPlacement.LOWER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    # Cross-stratum 8 C delta (upper 34 C vs canopy 26 C) stays within the coarse 10 C
    # vertical plausibility ceiling so real hot upper / humid lower strata are never discarded,
    # while thermal_temperature_c still isolates canopy (26 C) from hot upper (34 C).
    assert temp_res.rejected_outlier_ids == ()
    assert env.temperature_c == pytest.approx(27.333)
    assert env.relative_humidity_pct == pytest.approx(53.0)
    assert env.thermal_temperature_c == pytest.approx(26.0)
    assert env.mold_temperature_c == pytest.approx(22.0)
    assert env.mold_relative_humidity_pct == pytest.approx(63.0)
    assert temp_res.top_value == pytest.approx(34.0)
    assert temp_res.bottom_value == pytest.approx(22.0)
    assert temp_res.stratification_delta == pytest.approx(12.0)
    assert rh_res.top_value == pytest.approx(44.0)
    assert rh_res.bottom_value == pytest.approx(63.0)
    assert rh_res.stratification_delta == pytest.approx(-19.0)

    # Gross cross-stratum fault (probe resting on hot LED at 50 C) exceeds the 10 C ceiling
    # and is rejected, while co-located canopy outliers are rejected at the tighter 4 C limit.
    env_fault, temp_fault, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_1", 25.0, placement=SensorPlacement.CANOPY),
                SensorSample("canopy_2", 25.4, placement=SensorPlacement.CANOPY),
                SensorSample("canopy_bad", 32.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_t", 22.6, placement=SensorPlacement.LOWER),
                SensorSample("upper_led_fault", 50.0, placement=SensorPlacement.UPPER),
            ],
            humidity_samples=[SensorSample("canopy_rh", 52.0, placement=SensorPlacement.CANOPY)],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    assert temp_fault.rejected_outlier_ids == ("canopy_bad", "upper_led_fault")
    assert temp_fault.active_sensor_ids == ("canopy_1", "canopy_2", "lower_t")
    assert temp_fault.degraded is True
    assert env_fault.thermal_temperature_c == pytest.approx(25.4)
    assert env_fault.mold_temperature_c == pytest.approx(22.6)

    # Two-probe canopy+upper without outlier rejection isolates canopy from hot upper.
    env2, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 29.0, placement=SensorPlacement.CANOPY),
                SensorSample("upper_t", 33.0, placement=SensorPlacement.UPPER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 50.0, placement=SensorPlacement.CANOPY),
                SensorSample("upper_rh", 46.0, placement=SensorPlacement.UPPER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    assert env2.temperature_c == pytest.approx(31.0)
    assert env2.thermal_temperature_c == pytest.approx(29.0)
    assert env2.stratification_temp_delta_c == pytest.approx(4.0)
    assert is_zone_stratified(env2) is True

    # Fallback mold channel when neither canopy nor lower exists (only controller_probe).
    only_ctrl_rh = fuse_sensor_samples(
        [SensorSample("ctrl_rh", 63.0, placement=SensorPlacement.CONTROLLER_PROBE)],
        min_valid=1.0,
        max_valid=100.0,
    )
    assert only_ctrl_rh.mold_value == pytest.approx(63.0)
    assert only_ctrl_rh.top_value is None
    assert only_ctrl_rh.bottom_value is None
    assert only_ctrl_rh.stratification_delta is None
    assert only_ctrl_rh.degraded is False


@pytest.mark.parametrize(
    ("samples", "expected_thermal", "expected_active", "expected_unavail"),
    [
        (
            [
                SensorSample(
                    "canopy_t", None, placement=SensorPlacement.CANOPY, is_available=False
                ),
                SensorSample("upper_1", 31.0, placement=SensorPlacement.UPPER),
                SensorSample("upper_2", 32.5, placement=SensorPlacement.UPPER),
                SensorSample("ctrl_t", 27.0, placement=SensorPlacement.CONTROLLER_PROBE),
                SensorSample("lower_t", 23.0, placement=SensorPlacement.LOWER),
            ],
            32.5,
            ("upper_1", "upper_2", "ctrl_t", "lower_t"),
            ("canopy_t",),
        ),
        (
            [
                SensorSample(
                    "canopy_t", None, placement=SensorPlacement.CANOPY, is_available=False
                ),
                SensorSample("ctrl_1", 26.0, placement=SensorPlacement.CONTROLLER_PROBE),
                SensorSample("ctrl_2", 27.5, placement=SensorPlacement.CONTROLLER_PROBE),
                SensorSample("lower_t", 23.0, placement=SensorPlacement.LOWER),
            ],
            27.5,
            ("ctrl_1", "ctrl_2", "lower_t"),
            ("canopy_t",),
        ),
        (
            [
                SensorSample(
                    "canopy_t", None, placement=SensorPlacement.CANOPY, is_available=False
                ),
                SensorSample("upper_t", None, placement=SensorPlacement.UPPER, is_available=False),
                SensorSample(
                    "ctrl_t",
                    None,
                    placement=SensorPlacement.CONTROLLER_PROBE,
                    is_available=False,
                ),
                SensorSample("lower_1", 22.0, placement=SensorPlacement.LOWER),
                SensorSample("lower_2", 23.5, placement=SensorPlacement.LOWER),
            ],
            23.5,
            ("lower_1", "lower_2"),
            ("canopy_t", "upper_t", "ctrl_t"),
        ),
    ],
    ids=["fallback_upper", "fallback_controller_probe", "fallback_lower"],
)
def test_canopy_failure_thermal_fallback_chain(
    samples: list[SensorSample],
    expected_thermal: float,
    expected_active: tuple[str, ...],
    expected_unavail: tuple[str, ...],
) -> None:
    """Verify deterministic thermal fallback order upper -> controller_probe -> lower + degraded."""
    res = fuse_sensor_samples(samples, min_valid=-40.0, max_valid=70.0)
    assert res.thermal_value == pytest.approx(expected_thermal)
    assert res.active_sensor_ids == expected_active
    assert res.unavailable_sensor_ids == expected_unavail
    assert res.degraded is True


def test_engine_per_channel_mold_and_thermal_safety_isolation() -> None:
    """Verify P1 mold on lower probe, dew-point condensation, and canopy-first thermal guard."""
    late_flower_targets = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        carbon_filter_installed=True,
    )

    # 1) Lower probe at 65% RH (> 55% late-flower hard max) while canopy is 43% -> AVERAGE is 54%
    # (below ceiling), yet P1 mold guard MUST engage on lower probe!
    env_mold, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 24.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_t", 21.5, placement=SensorPlacement.LOWER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 43.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_rh", 65.0, placement=SensorPlacement.LOWER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    assert env_mold.relative_humidity_pct == pytest.approx(54.0)
    assert env_mold.mold_relative_humidity_pct == pytest.approx(65.0)
    snap_mold = make_tick(
        _NOW,
        targets=late_flower_targets,
        growbox=env_mold,
        actuators=(
            ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0),
            ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        ),
    )
    res_mold = evaluate_tick(snap_mold)
    assert any(ev.code == "botrytis_mold_ceiling" for ev in res_mold.safety_events)
    exh_cmd = _command_for(res_mold, ActuatorRole.EXHAUST_FAN)
    assert exh_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert exh_cmd.reason_key == "mold_guard_purge"
    assert exh_cmd.level_pct == pytest.approx(100.0)
    circ_mold_cmd = _command_for(res_mold, ActuatorRole.CIRCULATION_FAN)
    assert circ_mold_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # Coordinator read-model mold assessment agrees with engine P1 mold guard.
    coord_data = GrowboxCoordinatorData(
        snapshot=snap_mold,
        result=res_mold,
        room_arbitration=None,
        irrigation_zones={},
        sensor_degraded=False,
        in_startup_grace=False,
    )
    mold_assessment = assess_growbox_mold(coord_data)
    assert mold_assessment is not None
    assert mold_assessment.at_risk is True
    assert mold_assessment.rh_pct == pytest.approx(65.0)

    # 2) Cold, humid lower probe triggers P1 dew-point condensation guard even when RH stays
    # below the phase hard ceiling (75% in SEEDLING without AKF) and canopy air is safe.
    seedling_targets = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        carbon_filter_installed=False,
    )
    env_cond, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 25.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_t", 18.0, placement=SensorPlacement.LOWER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 60.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_rh", 74.0, placement=SensorPlacement.LOWER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE, day_leaf_offset_c=-2.5),
    )
    assert env_cond.mold_relative_humidity_pct == pytest.approx(74.0)
    assert env_cond.mold_temperature_c == pytest.approx(18.0)
    snap_cond = make_tick(
        _NOW,
        targets=seedling_targets,
        growbox=env_cond,
        actuators=(ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0),),
    )
    res_cond = evaluate_tick(snap_cond)
    cond_exh = _command_for(res_cond, ActuatorRole.EXHAUST_FAN)
    assert cond_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert cond_exh.reason_key == "mold_guard_purge"

    # 3) Hot upper probe (33.5 C) with healthy canopy (29.5 C): fused average (31.5 C) exceeds
    # thermal_dim_start_c (31.0 C), yet thermal dimming must NOT trip because canopy is isolated.
    veg_targets = resolve_effective_targets(
        GrowthPhase.EARLY_VEG, genetics=GeneticsType.PHOTOPERIOD
    )
    env_hot_upper, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 29.5, placement=SensorPlacement.CANOPY),
                SensorSample("upper_t", 33.5, placement=SensorPlacement.UPPER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 48.0, placement=SensorPlacement.CANOPY),
                SensorSample("upper_rh", 45.0, placement=SensorPlacement.UPPER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    assert env_hot_upper.temperature_c is not None
    assert env_hot_upper.temperature_c == pytest.approx(31.5)
    assert env_hot_upper.temperature_c > DEFAULT_THERMAL_DIM_START_TEMP_C
    assert env_hot_upper.thermal_temperature_c == pytest.approx(29.5)
    snap_hot_upper = make_tick(
        _NOW,
        targets=veg_targets,
        growbox=env_hot_upper,
        actuators=(
            ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, True, 100.0),
            ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        ),
    )
    res_hot_upper = evaluate_tick(snap_hot_upper)
    assert not any(ev.code == "high_temperature_dimming" for ev in res_hot_upper.safety_events)
    light_ok = _command_for(res_hot_upper, ActuatorRole.GROW_LIGHT)
    assert light_ok.turn_on is True
    assert light_ok.level_pct == pytest.approx(100.0)

    # 4) Converse: when canopy fails, thermal falls back to hot upper -> P1 dim, then P0 shutoff.
    env_fb_dim, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample(
                    "canopy_t", None, placement=SensorPlacement.CANOPY, is_available=False
                ),
                SensorSample("upper_t", 33.5, placement=SensorPlacement.UPPER),
            ],
            humidity_samples=[SensorSample("upper_rh", 45.0, placement=SensorPlacement.UPPER)],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    res_fb_dim = evaluate_tick(
        make_tick(
            _NOW,
            targets=veg_targets,
            growbox=env_fb_dim,
            actuators=(ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, True, 100.0),),
        )
    )
    assert any(ev.code == "high_temperature_dimming" for ev in res_fb_dim.safety_events)
    light_dim = _command_for(res_fb_dim, ActuatorRole.GROW_LIGHT)
    assert light_dim.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert light_dim.turn_on is True
    assert light_dim.level_pct is not None
    assert light_dim.level_pct < 100.0

    env_fb_crit, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample(
                    "canopy_t", None, placement=SensorPlacement.CANOPY, is_available=False
                ),
                SensorSample("upper_t", 44.0, placement=SensorPlacement.UPPER),
            ],
            humidity_samples=[SensorSample("upper_rh", 40.0, placement=SensorPlacement.UPPER)],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    res_fb_crit = evaluate_tick(
        make_tick(
            _NOW,
            targets=veg_targets,
            growbox=env_fb_crit,
            actuators=(ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, True, 100.0),),
        )
    )
    assert any(ev.code == "critical_over_temperature" for ev in res_fb_crit.safety_events)
    light_off = _command_for(res_fb_crit, ActuatorRole.GROW_LIGHT)
    assert light_off.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert light_off.turn_on is False
    assert light_off.level_pct == pytest.approx(0.0)


def test_engine_stratification_circulation_boost_scaling_quiet_and_drying_lock() -> None:
    """Verify threshold gating, proportional ΔT/ΔRH scaling, quiet-hours cap, and drying lock."""
    veg_targets = resolve_effective_targets(
        GrowthPhase.EARLY_VEG, genetics=GeneticsType.PHOTOPERIOD
    )
    base_cfg = ControllerConfig(min_circulation_pct=30.0, max_circulation_pct=75.0)
    circ_act = (ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),)

    # 1) Exact threshold values (ΔT = +3.0 C, ΔRH = -10.0%) do NOT trigger stratification boost.
    env_at_limit, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 25.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_t", 22.0, placement=SensorPlacement.LOWER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 52.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_rh", 62.0, placement=SensorPlacement.LOWER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.CANOPY_PRIORITY),
    )
    assert env_at_limit.stratification_temp_delta_c == pytest.approx(3.0)
    assert env_at_limit.stratification_rh_delta_pct == pytest.approx(-10.0)
    assert is_zone_stratified(env_at_limit) is False
    res_at_limit = evaluate_tick(
        make_tick(
            _NOW,
            targets=veg_targets,
            growbox=env_at_limit,
            actuators=circ_act,
            counters=PersistentCounters(last_tick_utc=_NOW - timedelta(minutes=10)),
            config=base_cfg,
        )
    )
    circ_base = _command_for(res_at_limit, ActuatorRole.CIRCULATION_FAN)
    assert circ_base.reason_key != "stratification_mixing_boost"
    assert circ_base.level_pct == pytest.approx(30.0)
    assert res_at_limit.counters.unmet_demand.stratification_hours == 0.0

    # 2) Moderate vertical stratification (ΔT = +3.5 C) triggers proportional bounded P3 boost
    #    (+20 pp quantized step above min_circulation=30% -> 50%) and exact 10-min hour tracking.
    env_strat, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 25.5, placement=SensorPlacement.CANOPY),
                SensorSample("lower_t", 22.0, placement=SensorPlacement.LOWER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 55.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_rh", 58.0, placement=SensorPlacement.LOWER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.CANOPY_PRIORITY),
    )
    assert env_strat.stratification_temp_delta_c == pytest.approx(3.5)
    assert is_zone_stratified(env_strat) is True
    res_strat = evaluate_tick(
        make_tick(
            _NOW,
            targets=veg_targets,
            growbox=env_strat,
            actuators=circ_act,
            counters=PersistentCounters(last_tick_utc=_NOW - timedelta(minutes=10)),
            config=base_cfg,
        )
    )
    circ_cmd = _command_for(res_strat, ActuatorRole.CIRCULATION_FAN)
    assert circ_cmd.turn_on is True
    assert circ_cmd.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert circ_cmd.reason_key == "stratification_mixing_boost"
    assert circ_cmd.level_pct == pytest.approx(50.0)
    assert res_strat.counters.unmet_demand.stratification_hours == pytest.approx(
        10.0 / 60.0, abs=1e-4
    )

    # 3) Severe RH-driven stratification (ΔT = +1.0 C, ΔRH = -22.0%) scales to max +30 pp -> 60%.
    env_rh_strat, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=[
                SensorSample("canopy_t", 24.5, placement=SensorPlacement.CANOPY),
                SensorSample("lower_t", 23.5, placement=SensorPlacement.LOWER),
            ],
            humidity_samples=[
                SensorSample("canopy_rh", 42.0, placement=SensorPlacement.CANOPY),
                SensorSample("lower_rh", 64.0, placement=SensorPlacement.LOWER),
            ],
            is_lights_on=True,
        ),
        config=FusionConfig(strategy=FusionStrategy.CANOPY_PRIORITY),
    )
    assert env_rh_strat.stratification_rh_delta_pct == pytest.approx(-22.0)
    assert is_zone_stratified(env_rh_strat) is True
    res_rh_strat = evaluate_tick(
        make_tick(
            _NOW,
            targets=veg_targets,
            growbox=env_rh_strat,
            actuators=circ_act,
            config=base_cfg,
        )
    )
    circ_rh = _command_for(res_rh_strat, ActuatorRole.CIRCULATION_FAN)
    assert circ_rh.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert circ_rh.reason_key == "stratification_mixing_boost"
    assert circ_rh.level_pct == pytest.approx(60.0)

    # 4) Quiet hours cap bounds the gentle P3 stratification boost.
    res_quiet = evaluate_tick(
        make_tick(
            _NOW,
            local_time=time(23, 0),
            targets=veg_targets,
            growbox=env_strat,
            actuators=circ_act,
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_circulation_pct=35.0,
            ),
        )
    )
    circ_quiet = _command_for(res_quiet, ActuatorRole.CIRCULATION_FAN)
    assert circ_quiet.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert circ_quiet.reason_key == "stratification_mixing_boost"
    assert circ_quiet.level_pct == pytest.approx(35.0)

    # 5) Drying anti-case-hardening lock is NEVER overridden by stratification.
    drying_targets = resolve_effective_targets(
        GrowthPhase.DRYING, genetics=GeneticsType.PHOTOPERIOD
    )
    res_dry = evaluate_tick(
        make_tick(
            _NOW,
            targets=drying_targets,
            growbox=env_strat,
            actuators=(
                ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 25.0),
            ),
            config=ControllerConfig(drying_circulation_pct=25.0),
        )
    )
    circ_dry = _command_for(res_dry, ActuatorRole.CIRCULATION_FAN)
    assert circ_dry.reason_key == "drying_gentle_anti_case_hardening"
    assert circ_dry.level_pct == pytest.approx(25.0)


def test_storage_codec_roundtrips_stratification_hours() -> None:
    """Verify stratification_hours persistence roundtrip and default on missing key."""
    assert STORAGE_MINOR_VERSION >= 3
    state = StoredGrowboxState(
        counters=PersistentCounters(
            unmet_demand=UnmetDemandCounters(observed_hours=80.0, stratification_hours=18.5)
        )
    )
    encoded = serialize_stored_state(state)
    decoded = deserialize_stored_state(
        StoredGrowboxState,
        encoded,
        default_phase=GrowthPhase.EARLY_VEG,
        default_mode=OperatingMode.AUTOPILOT,
    )
    assert decoded.counters.unmet_demand.stratification_hours == pytest.approx(18.5)

    # Missing stratification_hours decodes cleanly to 0.0
    del encoded["counters"]["unmet_demand"]["stratification_hours"]
    missing_decoded = deserialize_stored_state(
        StoredGrowboxState,
        encoded,
        default_phase=GrowthPhase.EARLY_VEG,
        default_mode=OperatingMode.AUTOPILOT,
    )
    assert missing_decoded.counters.unmet_demand.stratification_hours == 0.0


def test_telemetry_sensor_placement_resolution_and_staleness_isolation(
    hass: HomeAssistant,
) -> None:
    """Verify case-insensitive placement resolution, list-order defaults, and stale isolation."""
    saved: dict[str, object] = {
        "sensor.probe_a_temp": "upper",
        "sensor.invalid_temp": "retired_ambient",
    }
    assert resolve_sensor_placement("sensor.probe_a_temp", index=0, sensor_placements=saved) is (
        SensorPlacement.UPPER
    )
    assert resolve_sensor_placement("SENSOR.PROBE_A_TEMP", index=0, sensor_placements=saved) is (
        SensorPlacement.UPPER
    )
    assert resolve_sensor_placement("sensor.invalid_temp", index=0, sensor_placements=saved) is (
        SensorPlacement.CANOPY
    )
    assert resolve_sensor_placement("sensor.invalid_temp", index=1, sensor_placements=saved) is (
        SensorPlacement.LOWER
    )
    assert resolve_sensor_placement("sensor.unmapped", index=0, sensor_placements=None) is (
        SensorPlacement.CANOPY
    )
    assert resolve_sensor_placement("sensor.unmapped", index=2, sensor_placements=None) is (
        SensorPlacement.LOWER
    )

    fresh_ts = _NOW - timedelta(minutes=5)
    stale_ts = _NOW - timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 120.0)

    def _set_sensor(entity_id: str, value: str, *, reported_at: datetime, unit: str) -> None:
        hass.states.async_set(entity_id, value, {"unit_of_measurement": unit})
        state = hass.states.get(entity_id)
        assert state is not None
        object.__setattr__(state, "last_reported", reported_at)
        object.__setattr__(state, "last_updated", reported_at)

    _set_sensor("sensor.t_canopy", "25.0", reported_at=fresh_ts, unit="°C")
    _set_sensor("sensor.t_lower", "21.5", reported_at=fresh_ts, unit="°C")
    _set_sensor("sensor.t_stale_mon", "48.0", reported_at=stale_ts, unit="°C")
    _set_sensor("sensor.h_canopy", "50.0", reported_at=fresh_ts, unit="%")

    # Stale monitor_only probe must NOT mark the channel stale or degraded.
    raw = read_growbox_raw_inputs(
        hass,
        data={
            CONF_TEMP_SENSORS: ["sensor.t_canopy", "sensor.t_lower", "sensor.t_stale_mon"],
            CONF_HUMIDITY_SENSORS: ["sensor.h_canopy"],
        },
        options={
            CONF_FUSION_STRATEGY: FusionStrategy.AVERAGE.value,
            CONF_SENSOR_PLACEMENTS: {"sensor.t_stale_mon": SensorPlacement.MONITOR_ONLY.value},
        },
        now_utc=_NOW,
    )
    env, temp_res, _ = fuse_growbox_raw_inputs(raw, is_lights_on=True, minutes_into_period=60.0)
    assert temp_res.degraded is False
    assert temp_res.stale_sensor_ids == ()
    assert temp_res.monitor_only_sensor_ids == ("sensor.t_stale_mon",)
    assert temp_res.active_sensor_ids == ("sensor.t_canopy", "sensor.t_lower")
    assert env.thermal_temperature_c == pytest.approx(25.0)
    assert env.stratification_temp_delta_c == pytest.approx(3.5)

    # By contrast, a stale CANOPY control probe marks the channel degraded and falls back to LOWER.
    _set_sensor("sensor.t_canopy", "25.0", reported_at=stale_ts, unit="°C")
    raw_stale = read_growbox_raw_inputs(
        hass,
        data={
            CONF_TEMP_SENSORS: ["sensor.t_canopy", "sensor.t_lower"],
            CONF_HUMIDITY_SENSORS: ["sensor.h_canopy"],
        },
        options={CONF_FUSION_STRATEGY: FusionStrategy.AVERAGE.value},
        now_utc=_NOW,
    )
    env_stale_canopy, temp_stale_res, _ = fuse_growbox_raw_inputs(
        raw_stale, is_lights_on=True, minutes_into_period=60.0
    )
    assert temp_stale_res.degraded is True
    assert temp_stale_res.stale_sensor_ids == ("sensor.t_canopy",)
    assert temp_stale_res.active_sensor_ids == ("sensor.t_lower",)
    assert env_stale_canopy.thermal_temperature_c == pytest.approx(21.5)


async def test_device_grouped_sensor_placement_options_advisor_faults_and_widgets(
    hass: HomeAssistant,
) -> None:
    """End-to-end test for device-grouped options step, advisor, monitor_only faults & widgets."""
    entry = make_growbox_entry(
        name="Placement Tent",
        temp_sensors=("sensor.probe_a_temp", "sensor.probe_b_temp", "sensor.mon_temp"),
        humidity_sensors=("sensor.probe_a_rh", "sensor.probe_b_rh"),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        grow_light="light.tent_led",
        lights_on_time="06:00:00",
        exhaust_fan="fan.tent_exhaust",
        circulation_fans=("fan.tent_circ",),
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={CONF_FUSION_STRATEGY: FusionStrategy.CANOPY_PRIORITY.value},
    )
    entry.add_to_hass(hass)

    # Register Probe A temp + RH on one physical HA device and Probe B on another device
    # BEFORE setting states so HA assigns exact entity IDs without `_2` suffixes.
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev_a = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("test_probe", "probe_a")},
        name="Govee Canopy",
    )
    dev_b = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("test_probe", "probe_b")},
        name="Govee Lower",
    )
    for uid, obj_id, dev_id in (
        ("a_t", "probe_a_temp", dev_a.id),
        ("a_rh", "probe_a_rh", dev_a.id),
        ("b_t", "probe_b_temp", dev_b.id),
        ("b_rh", "probe_b_rh", dev_b.id),
    ):
        ent_reg.async_get_or_create(
            "sensor", "test_probe", uid, suggested_object_id=obj_id, device_id=dev_id
        )

    hass.states.async_set(
        "sensor.probe_a_temp",
        "27.0",
        {"friendly_name": "Probe A Temp", "unit_of_measurement": "°C"},
    )
    hass.states.async_set(
        "sensor.probe_a_rh", "48.0", {"friendly_name": "Probe A RH", "unit_of_measurement": "%"}
    )
    hass.states.async_set(
        "sensor.probe_b_temp",
        "23.2",
        {"friendly_name": "Probe B Temp", "unit_of_measurement": "°C"},
    )
    hass.states.async_set(
        "sensor.probe_b_rh", "61.0", {"friendly_name": "Probe B RH", "unit_of_measurement": "%"}
    )
    hass.states.async_set(
        "sensor.mon_temp",
        STATE_UNAVAILABLE,
        {"friendly_name": "Shelf Monitor Temp", "unit_of_measurement": "°C"},
    )
    hass.states.async_set("fan.tent_exhaust", "on", {"percentage": 40})
    hass.states.async_set("fan.tent_circ", "on", {"percentage": 30})
    hass.states.async_set("light.tent_led", "on", {"brightness": 200})

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Open OptionsFlow -> sensor_placements: Probe A (2 entities) grouped as 1 field!
    menu = await hass.config_entries.options.async_init(entry.entry_id)
    assert menu.get("type") is FlowResultType.MENU
    form = await hass.config_entries.options.async_configure(
        str(menu["flow_id"]),
        {"next_step_id": "sensor_placements"},
    )
    assert form.get("step_id") == "sensor_placements"
    schema = form.get("data_schema")
    assert schema is not None
    keys = [str(k.schema) for k in schema.schema]
    assert keys == ["Govee Canopy", "Govee Lower", "Shelf Monitor Temp"]

    done = await hass.config_entries.options.async_configure(
        str(form["flow_id"]),
        {
            "Govee Canopy": SensorPlacement.UPPER.value,
            "Govee Lower": SensorPlacement.LOWER.value,
            "Shelf Monitor Temp": SensorPlacement.MONITOR_ONLY.value,
        },
    )
    assert done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    saved = entry.options[CONF_SENSOR_PLACEMENTS]
    assert saved == {
        "sensor.probe_a_temp": "upper",
        "sensor.probe_a_rh": "upper",
        "sensor.probe_b_temp": "lower",
        "sensor.probe_b_rh": "lower",
        "sensor.mon_temp": "monitor_only",
    }

    # Telemetry reads placements & isolates unavailable monitor_only probe (no fault spam!).
    gb_raw = read_growbox_raw_inputs(hass, data=entry.data, options=entry.options)
    gb_env, temp_res, rh_res = fuse_growbox_raw_inputs(
        gb_raw, is_lights_on=True, minutes_into_period=60.0
    )
    assert temp_res.degraded is False
    assert temp_res.monitor_only_sensor_ids == ("sensor.mon_temp",)
    assert gb_env.stratification_temp_delta_c == pytest.approx(3.8)
    assert gb_env.stratification_rh_delta_pct == pytest.approx(-13.0)

    # Reloaded coordinator snapshot reflects the updated placements without sensor degradation.
    typed_entry = cast(KrautControlConfigEntry, entry)
    coord = typed_entry.runtime_data.coordinator
    assert coord.data is not None
    assert coord.data.sensor_degraded is False
    assert coord.data.snapshot.growbox.stratification_temp_delta_c == pytest.approx(3.8)
    assert coord.data.snapshot.growbox.stratification_rh_delta_pct == pytest.approx(-13.0)

    fault_reasons, fault_entities, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters=coord.adapters,
        domain_arbiter=coord.domain_arbiter,
        room_key=None,
        lung_sub=None,
        temp_res=temp_res,
        rh_res=rh_res,
        result=coord.data.result,
        in_startup_grace=False,
    )
    assert "sensor.mon_temp" not in fault_entities
    assert "sensor_unavailable" not in fault_reasons

    # Setup Advisor immediately flags no_canopy_probe_assigned (since upper+lower+monitor_only)
    # AND after warmup flags vertical_stratification_detected
    report = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, stratification_hours=20.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    rec_codes = [r.code for r in report.recommendations]
    assert "no_canopy_probe_assigned" in rec_codes
    assert "vertical_stratification_detected" in rec_codes

    # Climate widget returns probes + stratification metadata
    climate_ws = build_climate_targets_response(hass, language="en", growbox="Placement Tent")
    assert climate_ws["found"] is True
    assert "probes" in climate_ws
    assert len(climate_ws["probes"]) == 5
    mon_probe = next(p for p in climate_ws["probes"] if p["entity_id"] == "sensor.mon_temp")
    assert mon_probe["placement"] == "monitor_only"
    assert mon_probe["is_control"] is False
    assert mon_probe["unavailable"] is True
    assert mon_probe["value"] is None
    upper_probe = next(p for p in climate_ws["probes"] if p["entity_id"] == "sensor.probe_a_temp")
    assert upper_probe["placement"] == "upper"
    assert upper_probe["is_control"] is True
    assert upper_probe["value"] == pytest.approx(27.0)
    strat = climate_ws.get("stratification")
    assert strat is not None
    assert strat["temp_delta_c"] == pytest.approx(3.8)
    assert strat["rh_delta_pct"] == pytest.approx(-13.0)
    assert strat["temp_top_c"] == pytest.approx(27.0)
    assert strat["temp_bottom_c"] == pytest.approx(23.2)
    assert strat["rh_top_pct"] == pytest.approx(48.0)
    assert strat["rh_bottom_pct"] == pytest.approx(61.0)
    assert strat["is_stratified"] is True

    # Actuators widget returns tent sensors with placement labels (omitted for lung_room scope)
    act_ws = build_actuator_overview_response(
        hass, language="de", growbox="Placement Tent", scope="tent"
    )
    assert act_ws["found"] is True
    assert "sensors" in act_ws
    assert len(act_ws["sensors"]) == 5
    mon_row = next(s for s in act_ws["sensors"] if s["entity_id"] == "sensor.mon_temp")
    assert mon_row["placement_label"] == "Nur Überwachung"
    assert mon_row["is_unavailable"] is True
    ctrl_row = next(s for s in act_ws["sensors"] if s["entity_id"] == "sensor.probe_a_temp")
    assert ctrl_row["is_unavailable"] is False

    act_room_ws = build_actuator_overview_response(
        hass, language="en", growbox="Placement Tent", scope="lung_room"
    )
    assert "sensors" not in act_room_ws


def test_repair_flow_migrates_and_prunes_sensor_placements() -> None:
    """Rebinding or unbinding a missing sensor carries over or prunes its placement map."""
    opts: dict[str, object] = {
        CONF_SENSOR_PLACEMENTS: {
            "sensor.old_temp": "upper",
            "sensor.keep_temp": "canopy",
        }
    }
    assert _mutate_entity_in_mapping(opts, "sensor.missing_temp", "sensor.other") is False
    assert _mutate_entity_in_mapping(opts, "sensor.old_temp", "sensor.new_temp") is True
    assert opts[CONF_SENSOR_PLACEMENTS] == {
        "sensor.keep_temp": "canopy",
        "sensor.new_temp": "upper",
    }

    # Rebinding onto an entity that already has an explicit placement preserves the target's value.
    assert _mutate_entity_in_mapping(opts, "sensor.new_temp", "sensor.keep_temp") is True
    assert opts[CONF_SENSOR_PLACEMENTS] == {"sensor.keep_temp": "canopy"}

    # Unbinding the last key drops the empty placement dict cleanly.
    assert _mutate_entity_in_mapping(opts, "sensor.keep_temp", None) is True
    assert CONF_SENSOR_PLACEMENTS not in opts


def test_sensor_placement_groups_avoid_literal_numbered_name_collisions(
    hass: HomeAssistant,
) -> None:
    """Ensure a device literally named 'Sensor (2)' never collides with a duplicate 'Sensor'."""
    ext = MockConfigEntry(domain="esphome", title="Sensors")
    ext.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    dev_a = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "probe_a")},
        name="Sensor",
    )
    dev_b = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "probe_b")},
        name="Sensor (2)",
    )
    dev_c = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "probe_c")},
        name="Sensor",
    )

    ent_a = ent_reg.async_get_or_create(
        "sensor", "esphome", "uid_a", device_id=dev_a.id, config_entry=ext
    )
    ent_b = ent_reg.async_get_or_create(
        "sensor", "esphome", "uid_b", device_id=dev_b.id, config_entry=ext
    )
    ent_c = ent_reg.async_get_or_create(
        "sensor", "esphome", "uid_c", device_id=dev_c.id, config_entry=ext
    )

    groups_fwd = build_sensor_placement_groups(
        hass,
        {CONF_TEMP_SENSORS: [ent_a.entity_id, ent_b.entity_id, ent_c.entity_id]},
        {CONF_SENSOR_PLACEMENTS: {ent_c.entity_id: SensorPlacement.MONITOR_ONLY.value}},
    )
    keys_fwd = [g.field_key for g in groups_fwd]
    assert keys_fwd == ["Sensor", "Sensor (2)", "Sensor (3)"]
    assert len(set(keys_fwd)) == 3
    assert [g.default_placement for g in groups_fwd] == [
        SensorPlacement.CANOPY,
        SensorPlacement.LOWER,
        SensorPlacement.MONITOR_ONLY,
    ]
    schema_fwd = build_options_sensor_placements_schema(groups_fwd)
    assert len(schema_fwd.schema) == 3

    # Reverse order ("Sensor (2)" before two "Sensor" devices) also produces distinct keys
    groups_rev = build_sensor_placement_groups(
        hass,
        {CONF_TEMP_SENSORS: [ent_b.entity_id, ent_a.entity_id, ent_c.entity_id]},
        {},
    )
    keys_rev = [g.field_key for g in groups_rev]
    assert keys_rev == ["Sensor (2)", "Sensor", "Sensor (3)"]
    assert len(set(keys_rev)) == 3


def test_climate_widget_stratification_tier_fallbacks_and_live_fusion() -> None:
    """Cover vertical tier precedence, filtering, and live-fusion fallback on stale snapshots."""
    all_three = (
        SensorSample("sensor.u", 28.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.c", 25.0, placement=SensorPlacement.CANOPY),
        SensorSample("sensor.l", 22.0, placement=SensorPlacement.LOWER),
        SensorSample("sensor.mon", 50.0, placement=SensorPlacement.MONITOR_ONLY),
        SensorSample("sensor.stale", 40.0, placement=SensorPlacement.UPPER, is_stale=True),
        SensorSample("sensor.dead", None, placement=SensorPlacement.LOWER, is_available=False),
        SensorSample("sensor.oob", 120.0, placement=SensorPlacement.UPPER),
    )
    assert _resolve_vertical_tier_values(all_three, min_valid=-40.0, max_valid=70.0) == (
        28.0,
        22.0,
    )

    upper_canopy = (
        SensorSample("sensor.u", 27.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.c", 24.5, placement=SensorPlacement.CANOPY),
    )
    assert _resolve_vertical_tier_values(upper_canopy, min_valid=-40.0, max_valid=70.0) == (
        27.0,
        24.5,
    )

    canopy_lower = (
        SensorSample("sensor.c", 25.0, placement=SensorPlacement.CANOPY),
        SensorSample("sensor.l", 22.0, placement=SensorPlacement.LOWER),
    )
    assert _resolve_vertical_tier_values(canopy_lower, min_valid=-40.0, max_valid=70.0) == (
        25.0,
        22.0,
    )

    no_vertical_pair = (
        SensorSample("sensor.c", 25.0, placement=SensorPlacement.CANOPY),
        SensorSample("sensor.ctrl", 26.5, placement=SensorPlacement.CONTROLLER_PROBE),
    )
    assert _resolve_vertical_tier_values(no_vertical_pair, min_valid=-40.0, max_valid=70.0) == (
        None,
        None,
    )
    assert _resolve_channel_stratification(
        no_vertical_pair,
        snapshot_delta=1.5,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    ) == (None, None, None)

    # Matching snapshot delta reuses precomputed delta; stale/None delta falls back to live fusion.
    assert _resolve_channel_stratification(
        upper_canopy,
        snapshot_delta=2.5,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    ) == (2.5, 27.0, 24.5)
    assert _resolve_channel_stratification(
        canopy_lower,
        snapshot_delta=0.5,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    ) == (3.0, 25.0, 22.0)
    assert _resolve_channel_stratification(
        canopy_lower,
        snapshot_delta=None,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    ) == (3.0, 25.0, 22.0)
