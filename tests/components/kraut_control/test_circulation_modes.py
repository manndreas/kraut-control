"""Tests for canopy circulation modes, breeze variation, stratification boost, and switch gating."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, timezone

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.adapters import (
    FanActuatorAdapter,
    SwitchActuatorAdapter,
)
from custom_components.kraut_control.const import (
    DOMAIN,
    OPT_CIRCULATION_BREEZE_VARIATION,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
    resolve_manual_targets,
)
from custom_components.kraut_control.engine.exhaust_and_air import (
    _compute_breeze_variation_pct,
)
from custom_components.kraut_control.frontend import (
    build_dashboard_config,
    build_section_config,
    build_settings_catalog_response,
)
from custom_components.kraut_control.frontend.widgets.actuators import (
    build_actuator_overview_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import make_growbox_entry, make_tick, register_recording_services

_BASE_TIME = datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC)  # sin(phase) = 0
_PEAK_TIME = datetime(2026, 6, 15, 12, 1, 30, tzinfo=UTC)  # sin(phase) = +1
_TROUGH_TIME = datetime(2026, 6, 15, 12, 4, 30, tzinfo=UTC)  # sin(phase) = -1

# Deterministic 6-minute (360 s) unipolar breeze wave sampled every 30 s, quantized to 5% steps.
_EXPECTED_BREEZE_WAVE = (40.0, 40.0, 45.0, 45.0, 45.0, 40.0, 40.0, 35.0, 30.0, 30.0, 30.0, 35.0)

_DEFAULT_CIRC_ACTUATORS = (
    ActuatorStateSnapshot("fan.circ_ec", ActuatorRole.CIRCULATION_FAN, True, 30.0),
)


def _circ_snapshot(
    *,
    now: datetime = _PEAK_TIME,
    local_time: time = time(12, 0),
    phase: GrowthPhase = GrowthPhase.EARLY_VEG,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    targets: EffectivePhaseTargets | None = None,
    temp_c: float = 25.0,
    rh_pct: float = 62.0,
    strat_temp_delta_c: float | None = None,
    strat_rh_delta_pct: float | None = None,
    lung_temp_c: float | None = None,
    lung_rh_pct: float | None = None,
    contact_open: bool = False,
    actuators: tuple[ActuatorStateSnapshot, ...] = _DEFAULT_CIRC_ACTUATORS,
    config: ControllerConfig | None = None,
    maintenance_pause_until: datetime | None = None,
    prev_tick_seconds: float | None = None,
) -> TickSnapshot:
    resolved_targets = (
        targets
        if targets is not None
        else resolve_effective_targets(
            phase,
            genetics=genetics,
            carbon_filter_installed=True,
        )
    )
    counters = (
        PersistentCounters(last_tick_utc=now - timedelta(seconds=prev_tick_seconds))
        if prev_tick_seconds is not None
        else None
    )
    return make_tick(
        now,
        local_time=local_time,
        targets=resolved_targets,
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=temp_c,
            relative_humidity_pct=rh_pct,
            stratification_temp_delta_c=strat_temp_delta_c,
            stratification_rh_delta_pct=strat_rh_delta_pct,
            contact_open=contact_open,
        ),
        lung_temp_c=lung_temp_c,
        lung_rh_pct=lung_rh_pct,
        actuators=actuators,
        counters=counters,
        config=config or ControllerConfig(),
        maintenance_pause_until=maintenance_pause_until,
    )


def _circ_cmd(result: TickResult) -> ActuatorCommand:
    """Return the single circulation-fan command from ``result``, asserting uniqueness."""
    matches = [cmd for cmd in result.commands if cmd.role is ActuatorRole.CIRCULATION_FAN]
    assert len(matches) == 1, f"Expected 1 circulation command, got {len(matches)}: {matches}"
    return matches[0]


def _circ_cmds_by_id(result: TickResult) -> dict[str, ActuatorCommand]:
    """Return all circulation-fan commands in ``result`` keyed by ``actuator_id``."""
    return {
        cmd.actuator_id: cmd for cmd in result.commands if cmd.role is ActuatorRole.CIRCULATION_FAN
    }


def test_breeze_variation_deterministic_sinusoid_quantization_and_bounds() -> None:
    """Opt-in P3 breeze variation follows a deterministic 6-min 5%-step wave within bounds."""
    cfg_off = ControllerConfig(min_circulation_pct=30.0, max_circulation_pct=75.0)
    for offset in range(0, 360, 30):
        cmd_off = _circ_cmd(
            evaluate_tick(
                _circ_snapshot(now=_BASE_TIME + timedelta(seconds=offset), config=cfg_off)
            )
        )
        assert cmd_off.priority is PriorityTier.P3_AGRONOMIC_TARGET
        assert cmd_off.reason_key == "canopy_baseline_breeze"
        assert cmd_off.turn_on is True
        assert cmd_off.level_pct == pytest.approx(30.0)
        assert cmd_off.limit is None

    # Opt-in ON modulates deterministically over the 360 s period in 5% increments.
    cfg_on = ControllerConfig(
        min_circulation_pct=30.0,
        max_circulation_pct=75.0,
        circulation_breeze_variation=True,
    )
    wave: list[float] = []
    for offset in range(0, 360, 30):
        cmd = _circ_cmd(
            evaluate_tick(_circ_snapshot(now=_BASE_TIME + timedelta(seconds=offset), config=cfg_on))
        )
        assert cmd.priority is PriorityTier.P3_AGRONOMIC_TARGET
        assert cmd.reason_key == "canopy_breeze_variation"
        assert cmd.turn_on is True
        assert cmd.limit is None
        assert cmd.level_pct is not None
        assert cmd.level_pct % 5.0 == pytest.approx(0.0)
        wave.append(cmd.level_pct)

    assert tuple(wave) == _EXPECTED_BREEZE_WAVE

    # Identical 360 s later (deterministic, zero randomness).
    cmd_next = _circ_cmd(
        evaluate_tick(_circ_snapshot(now=_BASE_TIME + timedelta(seconds=450), config=cfg_on))
    )
    cmd_peak = _circ_cmd(evaluate_tick(_circ_snapshot(now=_PEAK_TIME, config=cfg_on)))
    assert cmd_next.level_pct == pytest.approx(cmd_peak.level_pct)
    assert cmd_peak.level_pct == pytest.approx(45.0)

    # Zero headroom (min == max) and sub-step headroom (< 5 pp) stay on baseline breeze.
    for max_pct in (30.0, 34.0):
        cmd_flat = _circ_cmd(
            evaluate_tick(
                _circ_snapshot(
                    now=_PEAK_TIME,
                    config=ControllerConfig(
                        min_circulation_pct=30.0,
                        max_circulation_pct=max_pct,
                        circulation_breeze_variation=True,
                    ),
                )
            )
        )
        assert cmd_flat.reason_key == "canopy_baseline_breeze"
        assert cmd_flat.level_pct == pytest.approx(30.0)

    # Exact 5 pp headroom enables variation across [30, 35]; 10 pp headroom bounds peak at 40%.
    cfg_step = ControllerConfig(
        min_circulation_pct=30.0,
        max_circulation_pct=35.0,
        circulation_breeze_variation=True,
    )
    cmd_step_trough = _circ_cmd(evaluate_tick(_circ_snapshot(now=_TROUGH_TIME, config=cfg_step)))
    cmd_step_peak = _circ_cmd(evaluate_tick(_circ_snapshot(now=_PEAK_TIME, config=cfg_step)))
    assert cmd_step_trough.reason_key == "canopy_breeze_variation"
    assert cmd_step_trough.level_pct == pytest.approx(30.0)
    assert cmd_step_peak.reason_key == "canopy_breeze_variation"
    assert cmd_step_peak.level_pct == pytest.approx(35.0)

    cmd_partial = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    max_circulation_pct=40.0,
                    circulation_breeze_variation=True,
                ),
            )
        )
    )
    assert cmd_partial.reason_key == "canopy_breeze_variation"
    assert cmd_partial.level_pct == pytest.approx(40.0)

    # Baseline 0% disables variation cleanly and leaves the fan OFF.
    cmd_zero = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                config=ControllerConfig(
                    min_circulation_pct=0.0,
                    max_circulation_pct=75.0,
                    circulation_breeze_variation=True,
                ),
            )
        )
    )
    assert cmd_zero.reason_key == "canopy_baseline_breeze"
    assert cmd_zero.turn_on is False
    assert cmd_zero.level_pct == pytest.approx(0.0)


def test_multi_fan_binary_protection_and_excluded_spares() -> None:
    """Multi-fan control protects binary switches, handles zero fans, and isolates excluded spares."""
    cfg_breeze = ControllerConfig(
        min_circulation_pct=30.0,
        max_circulation_pct=75.0,
        circulation_breeze_variation=True,
    )

    # 1) Multiple variable circulation fans modulate in lockstep.
    multi_var = (
        ActuatorStateSnapshot("fan.circ_top", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        ActuatorStateSnapshot("fan.circ_bottom", ActuatorRole.CIRCULATION_FAN, True, 30.0),
    )
    cmds_var = _circ_cmds_by_id(
        evaluate_tick(_circ_snapshot(now=_PEAK_TIME, actuators=multi_var, config=cfg_breeze))
    )
    assert set(cmds_var) == {"fan.circ_top", "fan.circ_bottom"}
    for cmd in cmds_var.values():
        assert cmd.reason_key == "canopy_breeze_variation"
        assert cmd.level_pct == pytest.approx(45.0)
        assert cmd.turn_on is True

    # 2) Mixed tent: variable fan modulates, binary switch fan holds steady baseline on breeze,
    #    while both fans receive RH boost commands identically.
    mixed = (
        ActuatorStateSnapshot(
            "fan.circ_ec", ActuatorRole.CIRCULATION_FAN, True, 30.0, is_binary=False
        ),
        ActuatorStateSnapshot(
            "switch.circ_clip", ActuatorRole.CIRCULATION_FAN, True, 100.0, is_binary=True
        ),
    )
    cmds_mixed = _circ_cmds_by_id(
        evaluate_tick(_circ_snapshot(now=_PEAK_TIME, actuators=mixed, config=cfg_breeze))
    )
    assert cmds_mixed["fan.circ_ec"].reason_key == "canopy_breeze_variation"
    assert cmds_mixed["fan.circ_ec"].level_pct == pytest.approx(45.0)
    assert cmds_mixed["switch.circ_clip"].reason_key == "canopy_baseline_breeze"
    assert cmds_mixed["switch.circ_clip"].level_pct == pytest.approx(30.0)
    assert cmds_mixed["switch.circ_clip"].turn_on is True

    # Mild P1 RH breach (+1.0 %RH over 68% AKF cap) ramps circulation smoothly (72.5%) for both
    # variable and binary fans; severe breach (>= +2.0 %RH) reaches full max_circulation_pct (75%).
    cmds_mixed_mild = _circ_cmds_by_id(
        evaluate_tick(
            _circ_snapshot(now=_PEAK_TIME, rh_pct=69.0, actuators=mixed, config=cfg_breeze)
        )
    )
    for cmd in cmds_mixed_mild.values():
        assert cmd.reason_key == "humidity_spike_canopy_boost"
        assert cmd.level_pct == pytest.approx(72.5)

    cmds_mixed_boost = _circ_cmds_by_id(
        evaluate_tick(
            _circ_snapshot(now=_PEAK_TIME, rh_pct=70.5, actuators=mixed, config=cfg_breeze)
        )
    )
    for cmd in cmds_mixed_boost.values():
        assert cmd.reason_key == "humidity_spike_canopy_boost"
        assert cmd.level_pct == pytest.approx(75.0)

    # 3) Zero circulation fans emits no circulation commands and never flags circulation cap.
    res_no_circ = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            phase=GrowthPhase.LATE_FLOWER,
            temp_c=22.0,
            rh_pct=60.0,
            actuators=(),
            config=cfg_breeze,
            prev_tick_seconds=30.0,
        )
    )
    assert _circ_cmds_by_id(res_no_circ) == {}
    assert res_no_circ.counters.unmet_demand.user_capped_circulation_hours == pytest.approx(0.0)
    assert ActuatorRole.CIRCULATION_FAN.value not in dict(
        res_no_circ.counters.limit_binding_seconds
    )

    # 4) Excluded spare circulation fan does not disturb active fan breeze modulation.
    with_spare_circ = (
        ActuatorStateSnapshot("fan.circ_main", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        ActuatorStateSnapshot(
            "fan.circ_spare",
            ActuatorRole.CIRCULATION_FAN,
            False,
            0.0,
            excluded=True,
            excluded_until=_PEAK_TIME + timedelta(hours=1),
        ),
    )
    cmds_spare_circ = _circ_cmds_by_id(
        evaluate_tick(_circ_snapshot(now=_PEAK_TIME, actuators=with_spare_circ, config=cfg_breeze))
    )
    assert cmds_spare_circ["fan.circ_main"].reason_key == "canopy_breeze_variation"
    assert cmds_spare_circ["fan.circ_main"].level_pct == pytest.approx(45.0)

    # 5) An excluded spare exhaust fan held OFF must not trigger false heat_boost on circulation;
    #    by contrast, an actively held primary exhaust fan DOES trigger heat_spike_canopy_boost.
    hold_until = _PEAK_TIME + timedelta(minutes=15)
    res_spare_exh = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            temp_c=28.5,
            rh_pct=55.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot("fan.circ_ec", ActuatorRole.CIRCULATION_FAN, True, 30.0),
                ActuatorStateSnapshot("fan.exh_main", ActuatorRole.EXHAUST_FAN, True, 60.0),
                ActuatorStateSnapshot(
                    "fan.exh_spare",
                    ActuatorRole.EXHAUST_FAN,
                    False,
                    0.0,
                    excluded=True,
                    manual_hold_until=hold_until,
                ),
            ),
            config=cfg_breeze,
        )
    )
    cmd_spare_exh = _circ_cmd(res_spare_exh)
    assert cmd_spare_exh.reason_key == "canopy_breeze_variation"
    assert cmd_spare_exh.level_pct == pytest.approx(45.0)

    res_held_exh = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            temp_c=28.5,
            rh_pct=55.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot("fan.circ_ec", ActuatorRole.CIRCULATION_FAN, True, 30.0),
                ActuatorStateSnapshot(
                    "fan.exh_main",
                    ActuatorRole.EXHAUST_FAN,
                    False,
                    0.0,
                    manual_hold_until=hold_until,
                ),
            ),
            config=cfg_breeze,
        )
    )
    cmd_held_exh = _circ_cmd(res_held_exh)
    assert cmd_held_exh.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert cmd_held_exh.reason_key == "heat_spike_canopy_boost"
    assert cmd_held_exh.level_pct == pytest.approx(75.0)


def test_night_quiet_hours_flowering_floor_and_safety_overrides() -> None:
    """Quiet hours, flowering dark-period 20% floor, P3 boosts, P1 overrides, and manual RH ceiling."""
    # 1) Quiet hours bounds breeze peak when headroom >= 5 pp and disables wave when < 5 pp.
    cmd_quiet_wave = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                local_time=time(23, 0),
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    max_circulation_pct=75.0,
                    quiet_hours_enabled=True,
                    quiet_max_circulation_pct=35.0,
                    circulation_breeze_variation=True,
                ),
            )
        )
    )
    assert cmd_quiet_wave.reason_key == "canopy_breeze_variation"
    assert cmd_quiet_wave.level_pct == pytest.approx(35.0)

    cmd_quiet_tight = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                local_time=time(23, 0),
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    max_circulation_pct=75.0,
                    quiet_hours_enabled=True,
                    quiet_max_circulation_pct=33.0,
                    circulation_breeze_variation=True,
                ),
            )
        )
    )
    assert cmd_quiet_tight.reason_key == "canopy_baseline_breeze"
    assert cmd_quiet_tight.level_pct == pytest.approx(30.0)

    # 2) Flowering dark period: humid canopy lifts baseline to 20% floor (modulating [20, 35])
    #    while grow light remains locked OFF by the dark-period light-leak guard.
    flower_actuators = (
        ActuatorStateSnapshot("fan.circ_ec", ActuatorRole.CIRCULATION_FAN, True, 20.0),
        ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, False, 0.0),
    )
    cfg_flower = ControllerConfig(
        min_circulation_pct=10.0,
        max_circulation_pct=75.0,
        circulation_breeze_variation=True,
    )
    res_flower_trough = evaluate_tick(
        _circ_snapshot(
            now=_TROUGH_TIME,
            local_time=time(23, 0),
            phase=GrowthPhase.LATE_FLOWER,
            temp_c=19.0,  # within LATE_FLOWER night band so cooling does not trigger heat_boost
            rh_pct=48.5,  # >= target_rh.high (48%), below +3% boost and below 52% mold
            actuators=flower_actuators,
            config=cfg_flower,
        )
    )
    cmd_flower_trough = _circ_cmd(res_flower_trough)
    light_cmd = next(c for c in res_flower_trough.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_cmd.turn_on is False
    assert cmd_flower_trough.reason_key == "canopy_breeze_variation"
    assert cmd_flower_trough.turn_on is True
    assert cmd_flower_trough.level_pct == pytest.approx(20.0)

    cmd_flower_peak = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                local_time=time(23, 0),
                phase=GrowthPhase.LATE_FLOWER,
                temp_c=19.0,
                rh_pct=48.5,
                actuators=flower_actuators,
                config=cfg_flower,
            )
        )
    )
    assert cmd_flower_peak.reason_key == "canopy_breeze_variation"
    assert cmd_flower_peak.level_pct == pytest.approx(35.0)

    # Even when quiet_max_circulation_pct < 20%, the flowering anti-stagnation floor wins.
    cmd_flower_quiet = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                local_time=time(23, 0),
                phase=GrowthPhase.LATE_FLOWER,
                temp_c=19.0,
                rh_pct=48.5,
                config=ControllerConfig(
                    min_circulation_pct=10.0,
                    max_circulation_pct=75.0,
                    quiet_hours_enabled=True,
                    quiet_max_circulation_pct=15.0,
                    circulation_breeze_variation=True,
                ),
            )
        )
    )
    assert cmd_flower_quiet.reason_key == "canopy_baseline_breeze"
    assert cmd_flower_quiet.level_pct == pytest.approx(20.0)

    # Non-flowering EARLY_VEG does not apply the 20% floor below the +3% RH boost threshold.
    cmd_veg_low = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_TROUGH_TIME,
                phase=GrowthPhase.EARLY_VEG,
                temp_c=25.0,
                rh_pct=65.5,  # >= target_rh.high (65%), <= 68% boost threshold
                config=ControllerConfig(min_circulation_pct=10.0, max_circulation_pct=75.0),
            )
        )
    )
    assert cmd_veg_low.reason_key == "canopy_baseline_breeze"
    assert cmd_veg_low.level_pct == pytest.approx(10.0)

    # 3) P3 RH boost uses strict +3% hysteresis (> target_rh.high + 3%) and respects quiet hours.
    #    Use LATE_VEG (target_rh.high=60%, hard_max=68%) so +3% (63%) stays below the P1 ceiling.
    cfg_quiet_breeze = ControllerConfig(
        min_circulation_pct=30.0,
        max_circulation_pct=75.0,
        quiet_hours_enabled=True,
        quiet_max_circulation_pct=35.0,
        circulation_breeze_variation=True,
    )
    cmd_rh_edge = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                phase=GrowthPhase.LATE_VEG,
                rh_pct=63.0,  # exact target_rh.high (60%) + 3% hysteresis -> still no boost
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    max_circulation_pct=75.0,
                    circulation_breeze_variation=True,
                ),
            )
        )
    )
    assert cmd_rh_edge.reason_key == "canopy_breeze_variation"
    assert cmd_rh_edge.level_pct == pytest.approx(45.0)

    res_rh_quiet = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            local_time=time(23, 0),
            phase=GrowthPhase.LATE_VEG,
            rh_pct=63.1,
            config=cfg_quiet_breeze,
            prev_tick_seconds=30.0,
        )
    )
    cmd_rh_quiet = _circ_cmd(res_rh_quiet)
    assert cmd_rh_quiet.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert cmd_rh_quiet.reason_key == "humidity_spike_canopy_boost"
    assert cmd_rh_quiet.level_pct == pytest.approx(35.0)
    assert cmd_rh_quiet.limit is not None
    assert cmd_rh_quiet.limit.kind == "quiet_hours"
    assert cmd_rh_quiet.limit.unconstrained_pct == pytest.approx(75.0)
    assert cmd_rh_quiet.limit.applied_pct == pytest.approx(35.0)
    assert res_rh_quiet.counters.unmet_demand.user_capped_circulation_hours > 0.0
    assert dict(res_rh_quiet.counters.limit_binding_seconds)[
        ActuatorRole.CIRCULATION_FAN.value
    ] == pytest.approx(30.0)

    # 4) P3 heat_boost (exhaust cooling gradient exhausted) suppresses breeze and respects quiet.
    res_heat_p3 = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            local_time=time(23, 0),
            temp_c=28.5,
            rh_pct=55.0,
            lung_temp_c=29.0,
            lung_rh_pct=50.0,
            config=cfg_quiet_breeze,
            prev_tick_seconds=30.0,
        )
    )
    cmd_heat_p3 = _circ_cmd(res_heat_p3)
    assert cmd_heat_p3.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert cmd_heat_p3.reason_key == "heat_spike_canopy_boost"
    assert cmd_heat_p3.level_pct == pytest.approx(35.0)
    assert cmd_heat_p3.limit is not None
    assert cmd_heat_p3.limit.kind == "quiet_hours"
    assert res_heat_p3.counters.unmet_demand.user_capped_circulation_hours > 0.0

    # 5) P1 mold_risk and P1 high_temp_override both bypass quiet hours and report user_max caps.
    res_mold = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            local_time=time(23, 0),
            phase=GrowthPhase.LATE_FLOWER,
            temp_c=22.0,
            rh_pct=60.0,  # > 52% hard max -> P1 mold
            config=cfg_quiet_breeze,
            prev_tick_seconds=30.0,
        )
    )
    cmd_mold = _circ_cmd(res_mold)
    assert cmd_mold.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert cmd_mold.reason_key == "humidity_spike_canopy_boost"
    assert cmd_mold.level_pct == pytest.approx(75.0)
    assert cmd_mold.limit is not None
    assert cmd_mold.limit.kind == "user_max"
    assert cmd_mold.limit.unconstrained_pct == pytest.approx(100.0)
    assert cmd_mold.limit.applied_pct == pytest.approx(75.0)
    assert res_mold.counters.unmet_demand.user_capped_circulation_hours > 0.0

    res_heat_p1 = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            local_time=time(23, 0),
            temp_c=35.0,
            rh_pct=50.0,
            config=cfg_quiet_breeze,
            prev_tick_seconds=30.0,
        )
    )
    cmd_heat_p1 = _circ_cmd(res_heat_p1)
    assert cmd_heat_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert cmd_heat_p1.reason_key == "heat_spike_canopy_boost"
    assert cmd_heat_p1.level_pct == pytest.approx(75.0)
    assert cmd_heat_p1.limit is not None
    assert cmd_heat_p1.limit.kind == "user_max"
    assert res_heat_p1.counters.unmet_demand.user_capped_circulation_hours > 0.0

    # 6) Manual temp-only mode (control_rh=False) derives anti-stagnation floor and RH boost
    #    threshold from effective_max_rh_pct - 2% (52 - 2 = 50% in LATE_FLOWER).
    manual_targets = resolve_manual_targets(
        resolve_effective_targets(GrowthPhase.LATE_FLOWER, carbon_filter_installed=True),
        target_mode=ManualTargetMode.TEMP_ONLY,
        target_temp_c=23.0,
    )
    assert manual_targets.control_rh is False
    assert manual_targets.effective_max_rh_pct == pytest.approx(52.0)

    cmd_manual_floor = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_TROUGH_TIME,
                targets=manual_targets,
                temp_c=23.0,
                rh_pct=50.0,
                config=ControllerConfig(min_circulation_pct=10.0, max_circulation_pct=75.0),
            )
        )
    )
    assert cmd_manual_floor.reason_key == "canopy_baseline_breeze"
    assert cmd_manual_floor.level_pct == pytest.approx(20.0)

    cmd_manual_boost = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                targets=manual_targets,
                temp_c=23.0,
                rh_pct=50.5,
                config=ControllerConfig(min_circulation_pct=10.0, max_circulation_pct=75.0),
            )
        )
    )
    assert cmd_manual_boost.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert cmd_manual_boost.reason_key == "humidity_spike_canopy_boost"
    assert cmd_manual_boost.level_pct == pytest.approx(75.0)


def test_drying_curing_and_tending_circulation_caps() -> None:
    """Drying, Curing, and tending pauses cap airflow while preserving P1 mold anti-stagnation."""
    # 1) Normal DRYING suppresses breeze variation cleanly with no limit alert.
    cmd_dry = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                phase=GrowthPhase.DRYING,
                temp_c=19.0,
                rh_pct=58.0,
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    max_circulation_pct=75.0,
                    drying_circulation_pct=25.0,
                    circulation_breeze_variation=True,
                ),
            )
        )
    )
    assert cmd_dry.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert cmd_dry.reason_key == "drying_gentle_anti_case_hardening"
    assert cmd_dry.turn_on is True
    assert cmd_dry.level_pct == pytest.approx(25.0)
    assert cmd_dry.limit is None

    # 2) DRYING during quiet hours caps below drying_circulation_pct and reports quiet_hours limit
    #    when a mixing boost is requested.
    cfg_dry_quiet = ControllerConfig(
        min_circulation_pct=30.0,
        max_circulation_pct=75.0,
        drying_circulation_pct=25.0,
        quiet_hours_enabled=True,
        quiet_max_circulation_pct=15.0,
        circulation_breeze_variation=True,
    )
    cmd_dry_quiet = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                local_time=time(23, 0),
                phase=GrowthPhase.DRYING,
                temp_c=19.0,
                rh_pct=58.0,
                config=cfg_dry_quiet,
            )
        )
    )
    assert cmd_dry_quiet.level_pct == pytest.approx(15.0)
    assert cmd_dry_quiet.limit is None

    cmd_dry_quiet_boost = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                local_time=time(23, 0),
                phase=GrowthPhase.DRYING,
                temp_c=19.0,
                rh_pct=58.0,
                strat_temp_delta_c=4.0,
                config=cfg_dry_quiet,
            )
        )
    )
    assert cmd_dry_quiet_boost.reason_key == "drying_gentle_anti_case_hardening"
    assert cmd_dry_quiet_boost.level_pct == pytest.approx(15.0)
    assert cmd_dry_quiet_boost.limit is not None
    assert cmd_dry_quiet_boost.limit.kind == "quiet_hours"
    assert cmd_dry_quiet_boost.limit.unconstrained_pct == pytest.approx(25.0)
    assert cmd_dry_quiet_boost.limit.applied_pct == pytest.approx(15.0)

    # 3) DRYING + P1 mold_risk bypasses quiet hours and enforces the 20% anti-stagnation floor.
    res_dry_mold = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            local_time=time(23, 0),
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=65.0,  # > 62% hard max -> mold_risk
            config=ControllerConfig(
                min_circulation_pct=10.0,
                max_circulation_pct=75.0,
                drying_circulation_pct=10.0,
                quiet_hours_enabled=True,
                quiet_max_circulation_pct=10.0,
            ),
            prev_tick_seconds=30.0,
        )
    )
    cmd_dry_mold = _circ_cmd(res_dry_mold)
    assert cmd_dry_mold.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert cmd_dry_mold.reason_key == "drying_gentle_anti_case_hardening"
    assert cmd_dry_mold.level_pct == pytest.approx(20.0)
    assert cmd_dry_mold.limit is not None
    assert cmd_dry_mold.limit.kind == "drying_cap"
    assert cmd_dry_mold.limit.unconstrained_pct == pytest.approx(75.0)
    assert cmd_dry_mold.limit.applied_pct == pytest.approx(20.0)
    assert res_dry_mold.counters.unmet_demand.user_capped_circulation_hours > 0.0

    # When max_circulation_pct == drying_circulation_pct < 95%, drying mold cap reports user_max.
    cmd_dry_user_max = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                phase=GrowthPhase.DRYING,
                temp_c=19.0,
                rh_pct=65.0,
                config=ControllerConfig(
                    min_circulation_pct=10.0,
                    max_circulation_pct=25.0,
                    drying_circulation_pct=25.0,
                ),
            )
        )
    )
    assert cmd_dry_user_max.level_pct == pytest.approx(25.0)
    assert cmd_dry_user_max.limit is not None
    assert cmd_dry_user_max.limit.kind == "user_max"
    assert cmd_dry_user_max.limit.unconstrained_pct == pytest.approx(100.0)
    assert cmd_dry_user_max.limit.applied_pct == pytest.approx(25.0)

    # 4) CURING enters standby (no tent circulation commands); any active phase target with
    #    allow_circulation_humidity_boost=False locks to gentle anti-case-hardening.
    res_curing = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            phase=GrowthPhase.CURING,
            temp_c=19.0,
            rh_pct=60.0,
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                drying_circulation_pct=25.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    assert _circ_cmds_by_id(res_curing) == {}

    no_boost_targets = replace(
        resolve_effective_targets(GrowthPhase.LATE_FLOWER, carbon_filter_installed=True),
        allow_circulation_humidity_boost=False,
    )
    cmd_no_boost = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                targets=no_boost_targets,
                temp_c=22.0,
                rh_pct=45.0,
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    max_circulation_pct=75.0,
                    drying_circulation_pct=25.0,
                    circulation_breeze_variation=True,
                ),
            )
        )
    )
    assert cmd_no_boost.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert cmd_no_boost.reason_key == "drying_gentle_anti_case_hardening"
    assert cmd_no_boost.level_pct == pytest.approx(25.0)

    # 5) Tending pause replaces breeze variation/boosts with steady tending_gentle_breeze
    #    and respects drying_circulation_pct during Drying.
    pause_until = _PEAK_TIME + timedelta(minutes=15)
    cmd_tend_veg = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                strat_temp_delta_c=4.5,
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    max_circulation_pct=75.0,
                    circulation_breeze_variation=True,
                ),
                maintenance_pause_until=pause_until,
            )
        )
    )
    assert cmd_tend_veg.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert cmd_tend_veg.reason_key == "tending_gentle_breeze"
    assert cmd_tend_veg.level_pct == pytest.approx(30.0)
    assert cmd_tend_veg.limit is None

    cmd_tend_dry = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                phase=GrowthPhase.DRYING,
                temp_c=19.0,
                rh_pct=58.0,
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    drying_circulation_pct=20.0,
                ),
                maintenance_pause_until=pause_until,
            )
        )
    )
    assert cmd_tend_dry.reason_key == "tending_gentle_breeze"
    assert cmd_tend_dry.level_pct == pytest.approx(20.0)


def test_proportional_stratification_boost_scaling_and_limit_reporting() -> None:
    """Stratification boost scales +15..+30 pp in 5% steps and surfaces LimitInfo when capped."""
    cfg = ControllerConfig(
        min_circulation_pct=30.0,
        max_circulation_pct=75.0,
        circulation_breeze_variation=True,  # must yield to stratification boost
    )

    # Exact thresholds (3.0 °C / 10.0% RH) do not trigger stratification (strict >).
    cmd_at_threshold = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                strat_temp_delta_c=3.0,
                strat_rh_delta_pct=10.0,
                config=cfg,
            )
        )
    )
    assert cmd_at_threshold.reason_key == "canopy_breeze_variation"
    assert cmd_at_threshold.level_pct == pytest.approx(45.0)

    # Mild ΔT = +3.2 °C -> +15 pp (30 -> 45%)
    cmd_mild = _circ_cmd(
        evaluate_tick(_circ_snapshot(now=_PEAK_TIME, strat_temp_delta_c=3.2, config=cfg))
    )
    assert cmd_mild.reason_key == "stratification_mixing_boost"
    assert cmd_mild.level_pct == pytest.approx(45.0)
    assert cmd_mild.limit is None

    # Moderate ΔT = ±4.6 °C -> +25 pp (30 -> 55%), symmetric for negative vertical gradient.
    for delta_c in (4.6, -4.6):
        cmd_mod = _circ_cmd(
            evaluate_tick(_circ_snapshot(now=_PEAK_TIME, strat_temp_delta_c=delta_c, config=cfg))
        )
        assert cmd_mod.reason_key == "stratification_mixing_boost"
        assert cmd_mod.level_pct == pytest.approx(55.0)
        assert cmd_mod.limit is None

    # Severe ΔRH = ±22.0% -> +30 pp max step (30 -> 60%).
    for delta_rh in (22.0, -22.0):
        cmd_sev = _circ_cmd(
            evaluate_tick(_circ_snapshot(now=_PEAK_TIME, strat_rh_delta_pct=delta_rh, config=cfg))
        )
        assert cmd_sev.reason_key == "stratification_mixing_boost"
        assert cmd_sev.level_pct == pytest.approx(60.0)
        assert cmd_sev.limit is None

    # user_max caps severe stratification (wants 60%, capped at 50%); not a climate-OOB cap.
    res_max = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            strat_rh_delta_pct=22.0,
            config=ControllerConfig(min_circulation_pct=30.0, max_circulation_pct=50.0),
            prev_tick_seconds=30.0,
        )
    )
    cmd_max = _circ_cmd(res_max)
    assert cmd_max.reason_key == "stratification_mixing_boost"
    assert cmd_max.level_pct == pytest.approx(50.0)
    assert cmd_max.limit is not None
    assert cmd_max.limit.kind == "user_max"
    assert cmd_max.limit.unconstrained_pct == pytest.approx(60.0)
    assert cmd_max.limit.applied_pct == pytest.approx(50.0)
    assert res_max.counters.unmet_demand.user_capped_circulation_hours == pytest.approx(0.0)
    assert ActuatorRole.CIRCULATION_FAN.value not in dict(res_max.counters.limit_binding_seconds)

    # Quiet hours caps severe stratification (wants 60%, capped at 35% -> LimitInfo quiet_hours).
    res_q = evaluate_tick(
        _circ_snapshot(
            now=_PEAK_TIME,
            local_time=time(23, 0),
            strat_rh_delta_pct=22.0,
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                quiet_hours_enabled=True,
                quiet_max_circulation_pct=35.0,
            ),
            prev_tick_seconds=30.0,
        )
    )
    cmd_q = _circ_cmd(res_q)
    assert cmd_q.reason_key == "stratification_mixing_boost"
    assert cmd_q.level_pct == pytest.approx(35.0)
    assert cmd_q.limit is not None
    assert cmd_q.limit.kind == "quiet_hours"
    assert cmd_q.limit.unconstrained_pct == pytest.approx(60.0)
    assert cmd_q.limit.applied_pct == pytest.approx(35.0)
    assert res_q.counters.unmet_demand.user_capped_circulation_hours == pytest.approx(0.0)
    assert ActuatorRole.CIRCULATION_FAN.value not in dict(res_q.counters.limit_binding_seconds)

    # Drying lock supersedes stratification boost and reports drying_cap LimitInfo.
    cmd_ds = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                phase=GrowthPhase.DRYING,
                temp_c=19.0,
                rh_pct=58.0,
                strat_temp_delta_c=4.0,
                config=ControllerConfig(
                    min_circulation_pct=30.0,
                    max_circulation_pct=75.0,
                    drying_circulation_pct=25.0,
                ),
            )
        )
    )
    assert cmd_ds.reason_key == "drying_gentle_anti_case_hardening"
    assert cmd_ds.level_pct == pytest.approx(25.0)
    assert cmd_ds.limit is not None
    assert cmd_ds.limit.kind == "drying_cap"
    assert cmd_ds.limit.unconstrained_pct == pytest.approx(75.0)
    assert cmd_ds.limit.applied_pct == pytest.approx(25.0)


def test_autoflower_anti_stagnation_floor_and_non_finite_air_guards() -> None:
    """Autoflower flowering keeps 20% humid floor; non-finite/negative air bounds stay safe."""
    # 1) Autoflower across all flowering phases (dark_period_light_leak_guard=False) still enforces
    #    the 20% anti-stagnation floor whenever canopy RH reaches target_rh.high.
    for phase in (GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER):
        auto_targets = resolve_effective_targets(
            phase,
            genetics=GeneticsType.AUTOFLOWER,
            carbon_filter_installed=True,
        )
        assert auto_targets.dark_period_light_leak_guard is False
        cmd_auto = _circ_cmd(
            evaluate_tick(
                _circ_snapshot(
                    now=_PEAK_TIME,
                    targets=auto_targets,
                    temp_c=23.0,
                    rh_pct=auto_targets.target_rh_pct.high + 0.5,
                    config=ControllerConfig(min_circulation_pct=10.0, max_circulation_pct=75.0),
                )
            )
        )
        assert cmd_auto.level_pct == pytest.approx(20.0)

    # 2) Negative drying_circulation_pct and NaN/Inf circulation bounds clamp safely.
    cmd_neg_dry = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                phase=GrowthPhase.DRYING,
                temp_c=19.0,
                rh_pct=58.0,
                config=ControllerConfig(drying_circulation_pct=-15.0),
            )
        )
    )
    assert cmd_neg_dry.level_pct == pytest.approx(0.0)
    assert cmd_neg_dry.turn_on is False

    cmd_nan_cfg = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                config=ControllerConfig(
                    min_circulation_pct=math.nan,
                    max_circulation_pct=math.inf,
                    quiet_max_circulation_pct=math.nan,
                ),
            )
        )
    )
    assert cmd_nan_cfg.level_pct == pytest.approx(30.0)

    # 3) Corrupt +inf on one stratification axis does not inflate a mild boost on the other axis.
    cmd_inf_strat = _circ_cmd(
        evaluate_tick(
            _circ_snapshot(
                now=_PEAK_TIME,
                strat_temp_delta_c=math.inf,
                strat_rh_delta_pct=11.0,
                config=ControllerConfig(min_circulation_pct=30.0, max_circulation_pct=75.0),
            )
        )
    )
    assert cmd_inf_strat.reason_key == "stratification_mixing_boost"
    assert cmd_inf_strat.level_pct == pytest.approx(45.0)

    # 4) Breeze helper handles naive, non-UTC tz-aware, pre-1970, inverted min>max, and NaN inputs.
    naive_peak = datetime(2026, 6, 15, 12, 1, 30)
    assert _compute_breeze_variation_pct(
        now_utc=naive_peak, base_pct=30.0, min_pct=30.0, max_pct=75.0
    ) == pytest.approx(45.0)

    cet_peak = _PEAK_TIME.astimezone(timezone(timedelta(hours=2)))
    assert _compute_breeze_variation_pct(
        now_utc=cet_peak, base_pct=30.0, min_pct=30.0, max_pct=75.0
    ) == pytest.approx(45.0)

    # 1969-12-31T23:55:30Z -> timestamp -270 s -> (-270 % 360) == 90 s (sine peak).
    pre_epoch = _compute_breeze_variation_pct(
        now_utc=datetime(1969, 12, 31, 23, 55, 30, tzinfo=UTC),
        base_pct=30.0,
        min_pct=30.0,
        max_pct=75.0,
    )
    assert pre_epoch == pytest.approx(45.0)

    assert _compute_breeze_variation_pct(
        now_utc=_PEAK_TIME, base_pct=math.nan, min_pct=50.0, max_pct=30.0
    ) == pytest.approx(50.0)


async def test_breeze_variation_switch_gating_persistence_adapter_flag_and_dashboard(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify switch capability gating, option persistence, adapter is_binary, dashboard & widgets."""
    # Freeze to daytime local time (US/Pacific 11:01:30) at sine wave peak (t % 360 == 90 s).
    freezer.move_to("2026-06-15T18:01:30+00:00")

    register_recording_services(
        hass,
        {
            "light": ("turn_on", "turn_off"),
            "fan": ("turn_on", "turn_off", "set_percentage"),
            "switch": ("turn_on", "turn_off"),
        },
    )

    hass.states.async_set("sensor.circ_t", "24.8")
    hass.states.async_set("sensor.circ_h", "60.0")
    hass.states.async_set(
        "fan.circ_var",
        STATE_ON,
        {"percentage": 30, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set("fan.circ_onoff", STATE_ON, {"supported_features": 0})
    hass.states.async_set("switch.circ_bin", STATE_ON)

    # 1) Adapter read_snapshot reports is_binary accurately for variable fan, binary fan, and switch.
    var_adapter = FanActuatorAdapter(
        hass,
        actuator_id="fan.circ_var",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="fan.circ_var",
    )
    onoff_fan_adapter = FanActuatorAdapter(
        hass,
        actuator_id="fan.circ_onoff",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="fan.circ_onoff",
    )
    bin_adapter = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.circ_bin",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="switch.circ_bin",
    )
    assert var_adapter.read_snapshot(now_utc=_BASE_TIME).is_binary is False
    assert onoff_fan_adapter.read_snapshot(now_utc=_BASE_TIME).is_binary is True
    assert bin_adapter.read_snapshot(now_utc=_BASE_TIME).is_binary is True

    # 2) Entry with variable circulation fan creates the switch, defaults OFF, persists ON/OFF,
    #    appears in Settings Hub & Airflow section, and renders localized reason in Actuators payload.
    entry_var = make_growbox_entry(
        entry_id="01KRAUTCIRCVAR0000000000",
        name="Variable Circ Tent",
        temp_sensors=("sensor.circ_t",),
        humidity_sensors=("sensor.circ_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        lights_on_time="06:00:00",
        carbon_filter_installed=False,
        circulation_fans=("fan.circ_var",),
        operating_mode="autopilot",
        options={},
    )
    entry_var.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_var.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    breeze_uid = entity_unique_id(entry_var.entry_id, "circulation_breeze_variation")
    breeze_eid = ent_reg.async_get_entity_id("switch", DOMAIN, breeze_uid)
    assert breeze_eid is not None
    state_off = hass.states.get(breeze_eid)
    assert state_off is not None
    assert state_off.state == STATE_OFF
    assert (
        entry_var.runtime_data.coordinator.build_controller_config().circulation_breeze_variation
        is False
    )

    # Turn switch ON -> persists in entry.options and feeds ControllerConfig.
    await hass.services.async_call("switch", "turn_on", {"entity_id": breeze_eid}, blocking=True)
    await hass.async_block_till_done()
    assert entry_var.options.get(OPT_CIRCULATION_BREEZE_VARIATION) is True
    assert (
        entry_var.runtime_data.coordinator.build_controller_config().circulation_breeze_variation
        is True
    )

    # Main dashboard stays uncluttered; Settings Hub and opt-in `section: airflow` expose the switch.
    dash = build_dashboard_config(hass, language="en")
    assert breeze_eid not in str(dash)
    airflow_sec = build_section_config(
        hass, section="airflow", growbox="Variable Circ Tent", language="en"
    )
    assert breeze_eid in str(airflow_sec)

    settings_hub = build_settings_catalog_response(
        hass, growbox="Variable Circ Tent", language="en"
    )
    breeze_rows = [
        row
        for gb in settings_hub["growboxes"]
        for group in gb["groups"]
        for row in group["rows"]
        if row["key"] == "circulation_breeze_variation"
    ]
    assert len(breeze_rows) == 1
    entity_ctrl = breeze_rows[0].get("entity_control")
    assert entity_ctrl is not None
    assert entity_ctrl["entity_id"] == breeze_eid
    assert entity_ctrl["domain"] == "switch"
    assert breeze_rows[0]["is_modified"] is True

    # Actuators overview surfaces localized breeze reason in EN and DE.
    payload_en = build_actuator_overview_response(hass, growbox="Variable Circ Tent", language="en")
    payload_de = build_actuator_overview_response(hass, growbox="Variable Circ Tent", language="de")
    dev_en = next(d for d in payload_en["devices"] if d["actuator_id"] == "fan.circ_var")
    dev_de = next(d for d in payload_de["devices"] if d["actuator_id"] == "fan.circ_var")
    assert dev_en["reason_key"] == "canopy_breeze_variation"
    assert dev_en["reason_label"] == "canopy wind-effect variation"
    assert dev_de["reason_label"] == "Umluft-Windvariation"

    # Turn switch back OFF -> persists False and reverts actuator reason to baseline breeze.
    await hass.services.async_call("switch", "turn_off", {"entity_id": breeze_eid}, blocking=True)
    await hass.async_block_till_done()
    assert entry_var.options.get(OPT_CIRCULATION_BREEZE_VARIATION) is False
    assert (
        entry_var.runtime_data.coordinator.build_controller_config().circulation_breeze_variation
        is False
    )
    payload_off = build_actuator_overview_response(
        hass, growbox="Variable Circ Tent", language="en"
    )
    dev_off = next(d for d in payload_off["devices"] if d["actuator_id"] == "fan.circ_var")
    assert dev_off["reason_key"] == "canopy_baseline_breeze"

    assert await hass.config_entries.async_unload(entry_var.entry_id)

    # 3) Mixed tent (variable fan + binary switch) DOES create the breeze switch.
    entry_mixed = make_growbox_entry(
        entry_id="01KRAUTCIRCMIX0000000000",
        name="Mixed Circ Tent",
        temp_sensors=("sensor.circ_t",),
        humidity_sensors=("sensor.circ_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        lights_on_time="06:00:00",
        carbon_filter_installed=False,
        circulation_fans=("switch.circ_bin", "fan.circ_var"),
        operating_mode="autopilot",
        options={},
    )
    entry_mixed.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_mixed.entry_id)
    await hass.async_block_till_done()

    mixed_uid = entity_unique_id(entry_mixed.entry_id, "circulation_breeze_variation")
    assert ent_reg.async_get_entity_id("switch", DOMAIN, mixed_uid) is not None
    assert await hass.config_entries.async_unload(entry_mixed.entry_id)

    # 4) Entries with ONLY binary circulation fans (switch.* or on/off fan.*) omit the switch.
    for entry_id, name, circ_fans in (
        ("01KRAUTCIRCBIN0000000000", "Binary Switch Tent", ("switch.circ_bin",)),
        ("01KRAUTCIRCONOFF00000000", "Binary Fan Tent", ("fan.circ_onoff",)),
    ):
        entry_bin = make_growbox_entry(
            entry_id=entry_id,
            name=name,
            temp_sensors=("sensor.circ_t",),
            humidity_sensors=("sensor.circ_h",),
            genetics_type="photoperiod",
            initial_phase="early_veg",
            lights_on_time="06:00:00",
            carbon_filter_installed=False,
            circulation_fans=circ_fans,
            operating_mode="autopilot",
            options={},
        )
        entry_bin.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry_bin.entry_id)
        await hass.async_block_till_done()

        bin_uid = entity_unique_id(entry_bin.entry_id, "circulation_breeze_variation")
        assert ent_reg.async_get_entity_id("switch", DOMAIN, bin_uid) is None
        assert await hass.config_entries.async_unload(entry_bin.entry_id)


def test_circulation_boost_hysteresis_latches_mild_p1_and_advisor_statelessness() -> None:
    """Verify hysteresis latches on all four circulation boosts, mild P1, and Advisor mode."""
    now = _PEAK_TIME
    cfg = ControllerConfig(
        min_circulation_pct=10.0,
        max_circulation_pct=80.0,
        circulation_breeze_variation=False,
    )
    circ = (ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 10.0),)

    # 1) heat_boost: EARLY_VEG day_temp_c=[24.5, 25.5]; does NOT engage at temp_err=0.4 °C (25.9),
    #    engages at >= 1.0 °C (26.6), holds at 0.6 °C (26.1), and releases below 0.5 °C (25.9).
    res_low_err = evaluate_tick(
        _circ_snapshot(
            now=now,
            phase=GrowthPhase.EARLY_VEG,
            temp_c=25.9,
            rh_pct=58.0,
            actuators=circ,
            config=cfg,
        )
    )
    assert _circ_cmd(res_low_err).reason_key == "canopy_baseline_breeze"
    assert res_low_err.counters.climate_loop.circ_heat_boost_latched is False

    res_heat_enter = evaluate_tick(
        _circ_snapshot(
            now=now,
            phase=GrowthPhase.EARLY_VEG,
            temp_c=26.6,
            rh_pct=58.0,
            actuators=circ,
            config=cfg,
        )
    )
    assert _circ_cmd(res_heat_enter).reason_key == "heat_spike_canopy_boost"
    assert _circ_cmd(res_heat_enter).level_pct == pytest.approx(80.0)
    assert res_heat_enter.counters.climate_loop.circ_heat_boost_latched is True

    res_heat_hold = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now + timedelta(seconds=30),
                phase=GrowthPhase.EARLY_VEG,
                temp_c=26.1,
                rh_pct=58.0,
                actuators=circ,
                config=cfg,
            ),
            counters=res_heat_enter.counters,
        )
    )
    assert _circ_cmd(res_heat_hold).reason_key == "heat_spike_canopy_boost"
    assert res_heat_hold.counters.climate_loop.circ_heat_boost_latched is True

    res_heat_rel = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now + timedelta(seconds=60),
                phase=GrowthPhase.EARLY_VEG,
                temp_c=25.9,
                rh_pct=58.0,
                actuators=circ,
                config=cfg,
            ),
            counters=res_heat_hold.counters,
        )
    )
    assert _circ_cmd(res_heat_rel).reason_key == "canopy_baseline_breeze"
    assert res_heat_rel.counters.climate_loop.circ_heat_boost_latched is False

    # 2) rh_boost: enters > 68.0 (target 65 + 3 without AKF), holds at 66.5 (> 66.0), releases <= 66.0.
    veg_no_akf = resolve_effective_targets(GrowthPhase.EARLY_VEG, carbon_filter_installed=False)
    res_rh_enter = evaluate_tick(
        replace(
            _circ_snapshot(now=now, temp_c=24.0, rh_pct=68.5, actuators=circ, config=cfg),
            targets=veg_no_akf,
        )
    )
    assert _circ_cmd(res_rh_enter).reason_key == "humidity_spike_canopy_boost"
    assert res_rh_enter.counters.climate_loop.circ_rh_boost_latched is True

    res_rh_hold = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now + timedelta(seconds=30),
                temp_c=24.0,
                rh_pct=66.5,
                actuators=circ,
                config=cfg,
            ),
            targets=veg_no_akf,
            counters=res_rh_enter.counters,
        )
    )
    assert _circ_cmd(res_rh_hold).reason_key == "humidity_spike_canopy_boost"
    assert res_rh_hold.counters.climate_loop.circ_rh_boost_latched is True

    res_rh_rel = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now + timedelta(seconds=60),
                temp_c=24.0,
                rh_pct=66.0,
                actuators=circ,
                config=cfg,
            ),
            targets=veg_no_akf,
            counters=res_rh_hold.counters,
        )
    )
    assert _circ_cmd(res_rh_rel).reason_key == "canopy_baseline_breeze"
    assert res_rh_rel.counters.climate_loop.circ_rh_boost_latched is False

    # 3) stratification_boost: enters |ΔT| > 3.0, holds at 2.7 (> 2.5), releases at <= 2.5.
    res_strat_enter = evaluate_tick(
        replace(
            _circ_snapshot(now=now, temp_c=24.0, rh_pct=55.0, actuators=circ, config=cfg),
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.0,
                relative_humidity_pct=55.0,
                stratification_temp_delta_c=3.2,
            ),
        )
    )
    assert _circ_cmd(res_strat_enter).reason_key == "stratification_mixing_boost"
    assert res_strat_enter.counters.climate_loop.circ_stratification_latched is True

    res_strat_hold = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now + timedelta(seconds=30),
                temp_c=24.0,
                rh_pct=55.0,
                actuators=circ,
                config=cfg,
            ),
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.0,
                relative_humidity_pct=55.0,
                stratification_temp_delta_c=2.7,
            ),
            counters=res_strat_enter.counters,
        )
    )
    assert _circ_cmd(res_strat_hold).reason_key == "stratification_mixing_boost"
    assert res_strat_hold.counters.climate_loop.circ_stratification_latched is True

    res_strat_rel = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now + timedelta(seconds=60),
                temp_c=24.0,
                rh_pct=55.0,
                actuators=circ,
                config=cfg,
            ),
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.0,
                relative_humidity_pct=55.0,
                stratification_temp_delta_c=2.5,
            ),
            counters=res_strat_hold.counters,
        )
    )
    assert _circ_cmd(res_strat_rel).reason_key == "canopy_baseline_breeze"
    assert res_strat_rel.counters.climate_loop.circ_stratification_latched is False

    # 4) anti_stagnation_needed in flower: LATE_FLOWER target_rh=[42, 48]; enters >= 48.0%,
    #    holds at 47.0% (> 46.5%), releases at <= 46.5%.
    res_as_enter = evaluate_tick(
        _circ_snapshot(
            now=now,
            phase=GrowthPhase.LATE_FLOWER,
            temp_c=22.0,
            rh_pct=48.0,
            actuators=circ,
            config=cfg,
        )
    )
    assert _circ_cmd(res_as_enter).level_pct == pytest.approx(20.0)
    assert res_as_enter.counters.climate_loop.circ_anti_stagnation_latched is True

    res_as_hold = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now + timedelta(seconds=30),
                phase=GrowthPhase.LATE_FLOWER,
                temp_c=22.0,
                rh_pct=47.0,
                actuators=circ,
                config=cfg,
            ),
            counters=res_as_enter.counters,
        )
    )
    assert _circ_cmd(res_as_hold).level_pct == pytest.approx(20.0)
    assert res_as_hold.counters.climate_loop.circ_anti_stagnation_latched is True

    res_as_rel = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now + timedelta(seconds=60),
                phase=GrowthPhase.LATE_FLOWER,
                temp_c=22.0,
                rh_pct=46.5,
                actuators=circ,
                config=cfg,
            ),
            counters=res_as_hold.counters,
        )
    )
    assert _circ_cmd(res_as_rel).level_pct == pytest.approx(10.0)
    assert res_as_rel.counters.climate_loop.circ_anti_stagnation_latched is False

    # 5) Mild P1 circulation (DRYING effective_max_rh_pct=62.0; breach=0.4 < 2.0) reports honest
    #    unconstrained_pct=56.0 when capped with max_circulation_pct == drying_circulation_pct == 25%.
    res_dry_mild = evaluate_tick(
        _circ_snapshot(
            now=now,
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=62.4,
            actuators=circ,
            config=ControllerConfig(
                min_circulation_pct=10.0,
                max_circulation_pct=25.0,
                drying_circulation_pct=25.0,
            ),
        )
    )
    cmd_dry_mild = _circ_cmd(res_dry_mild)
    assert cmd_dry_mild.limit is not None
    assert cmd_dry_mild.limit.kind == "user_max"
    assert cmd_dry_mild.limit.unconstrained_pct == pytest.approx(56.0)

    # 6) Advisor mode stays stateless even with all circulation latches True in frozen counters.
    all_latched = PersistentCounters(
        climate_loop=ClimateLoopState(
            circ_heat_boost_latched=True,
            circ_rh_boost_latched=True,
            circ_stratification_latched=True,
            circ_anti_stagnation_latched=True,
        )
    )
    res_adv = evaluate_tick(
        replace(
            _circ_snapshot(
                now=now,
                phase=GrowthPhase.LATE_FLOWER,
                temp_c=22.0,
                rh_pct=47.0,
                actuators=circ,
                config=cfg,
            ),
            operating_mode=OperatingMode.ADVISOR,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=22.0,
                relative_humidity_pct=47.0,
                stratification_temp_delta_c=2.7,
            ),
            counters=all_latched,
        )
    )
    adv_circ = next(c for c in res_adv.planned_commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert adv_circ.reason_key == "canopy_baseline_breeze"
    assert adv_circ.level_pct == pytest.approx(10.0)
