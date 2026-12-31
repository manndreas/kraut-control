"""Tests for multi-tent Lung-Room arbitration, KWL bounds, quiet hours, and assist."""

from __future__ import annotations

import math
import sys
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.const import (
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_ROOM_TO_TENT_GAIN,
    MIN_ROOM_TO_TENT_GAIN,
    RECOVERY_FROST_SHUTOFF_TEMP_C,
    RECOVERY_UNHEATED_CHILL_MARGIN_C,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    EnergyCounters,
    GrowthPhase,
    LimitInfo,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    LungRoomDemand,
    LungRoomStatus,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    SharedLungRoomTargets,
    VentilationRecoveryType,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    compute_psychrometrics,
    deduplicate_commands,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
    resolve_manual_targets,
)
from custom_components.kraut_control.engine.cycle_guards import (
    REASON_MIN_ON_CYCLE_GUARD,
    REASON_MUTUAL_EXCLUSION_GUARD,
)
from custom_components.kraut_control.engine.lung_demand import (
    LungDemandOutcome,
    LungDemandSignals,
    build_lung_room_demand,
    standby_lung_demand,
)
from custom_components.kraut_control.engine.models import (
    LimitedActuatorSummary,
    PsychrometricMetrics,
    SafetyEvent,
    UnmetDemandCounters,
    VentilationBoostAxis,
)
from custom_components.kraut_control.engine.tick_status import resolve_result_temp_band
from tools.simulate_climate import run_simulation

from ._helpers import full_actuators, make_tick


def _make_demand(
    *,
    growbox_id: str = "tent_1",
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    phase: GrowthPhase = GrowthPhase.EARLY_VEG,
    priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    moisture_priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    thermal_priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    ventilation_priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    window_open: bool = False,
    request_dehumidify: bool = False,
    request_humidify: bool = False,
    request_cool: bool = False,
    request_heat: bool = False,
    request_co2_ventilation: bool = False,
    throttle_ventilation: bool = False,
    desired_ventilation_pct: float | None = None,
    ventilation_boost_axis: VentilationBoostAxis | None = None,
    close_shading: bool = False,
    room_mold_breach: bool = False,
    max_room_rh_pct: float = DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    min_room_temp_c: float = 16.0,
    max_room_temp_c: float = 28.0,
    min_room_ventilation_pct: float = 0.0,
    max_room_ventilation_pct: float = 75.0,
    quiet_hours_active: bool = False,
    quiet_max_room_ventilation_pct: float = DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    quiet_pause_appliances: bool = False,
    target_room_temp_c: float | None = None,
    target_room_rh_pct: float | None = None,
    target_room_dehum_rh_pct: float | None = None,
    pre_cooling_offset_c: float = 0.0,
    base_cool_room_temp_c: float | None = None,
    thermal_error_c: float = 0.0,
    cooling_vs_humidity_share: float | None = None,
    heat_vs_dehum_cold_outdoor: bool = False,
    cold_outdoor_unrecovered: bool = False,
) -> LungRoomDemand:
    """Build a ``LungRoomDemand`` with compact defaults for arbitration tests."""
    return LungRoomDemand(
        growbox_id=growbox_id,
        operating_mode=operating_mode,
        phase=phase,
        priority=priority,
        moisture_priority=moisture_priority,
        thermal_priority=thermal_priority,
        ventilation_priority=ventilation_priority,
        window_open=window_open,
        request_dehumidify=request_dehumidify,
        request_humidify=request_humidify,
        request_cool=request_cool,
        request_heat=request_heat,
        request_co2_ventilation=request_co2_ventilation,
        throttle_ventilation=throttle_ventilation,
        desired_ventilation_pct=desired_ventilation_pct,
        ventilation_boost_axis=ventilation_boost_axis,
        close_shading=close_shading,
        room_mold_breach=room_mold_breach,
        max_room_rh_pct=max_room_rh_pct,
        min_room_temp_c=min_room_temp_c,
        max_room_temp_c=max_room_temp_c,
        min_room_ventilation_pct=min_room_ventilation_pct,
        max_room_ventilation_pct=max_room_ventilation_pct,
        quiet_hours_active=quiet_hours_active,
        quiet_max_room_ventilation_pct=quiet_max_room_ventilation_pct,
        quiet_pause_appliances=quiet_pause_appliances,
        target_room_temp_c=target_room_temp_c,
        target_room_rh_pct=target_room_rh_pct,
        target_room_dehum_rh_pct=target_room_dehum_rh_pct,
        pre_cooling_offset_c=pre_cooling_offset_c,
        base_cool_room_temp_c=base_cool_room_temp_c,
        thermal_error_c=thermal_error_c,
        cooling_vs_humidity_share=cooling_vs_humidity_share,
        heat_vs_dehum_cold_outdoor=heat_vs_dehum_cold_outdoor,
        cold_outdoor_unrecovered=cold_outdoor_unrecovered,
    )


def _make_arb_result(
    *,
    all_standby: bool = False,
    winning_growbox_id: str | None = "tent_1",
    winning_priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    effective_max_room_rh_pct: float = 65.0,
    window_open_paused: bool = False,
    transient_ventilation_throttled: bool = False,
    commands: Sequence[ActuatorCommand] = (),
    status: LungRoomStatus = LungRoomStatus.IDLE,
    quiet_hours_active: bool = False,
    moisture_winner_id: str | None = None,
    thermal_winner_id: str | None = None,
    ventilation_winner_id: str | None = None,
) -> LungRoomArbitrationResult:
    """Build a ``LungRoomArbitrationResult`` with compact defaults for reconcile tests."""
    return LungRoomArbitrationResult(
        all_standby=all_standby,
        winning_growbox_id=winning_growbox_id,
        winning_priority=winning_priority,
        effective_max_room_rh_pct=effective_max_room_rh_pct,
        window_open_paused=window_open_paused,
        transient_ventilation_throttled=transient_ventilation_throttled,
        commands=tuple(commands),
        status=status,
        quiet_hours_active=quiet_hours_active,
        moisture_winner_id=moisture_winner_id,
        thermal_winner_id=thermal_winner_id,
        ventilation_winner_id=ventilation_winner_id,
    )


def _make_signals(
    *,
    growbox_id: str = "box_a",
    is_lights_on: bool = True,
    lung_metrics: PsychrometricMetrics | None = None,
    window_open: bool = False,
    need_cooling: bool = False,
    need_heating: bool = False,
    need_drying: bool = False,
    need_humidifying: bool = False,
    mold_risk: bool = False,
    dehum_heat_blocked: bool = False,
    cooling_saturated: bool = False,
    drying_saturated: bool = False,
    high_temp_override: bool = False,
    dry_cooling_constrained: bool = False,
    cooling_vs_humidity_share: float | None = None,
    temp_err: float = 0.0,
    dt_seconds: float = 0.0,
    effective_temp_band: RangeBand | None = None,
    suppress_room_heat: bool = False,
    suppress_room_cool: bool = False,
    has_tent_heater: bool = False,
    has_tent_humidifier: bool = False,
    tent_humidifier_blocked: bool = False,
    vpd_err: float = 0.0,
    rh_deficit: float = 0.0,
    co2_ppm: float | None = None,
) -> LungDemandSignals:
    """Build ``LungDemandSignals`` with safe False defaults so tests highlight active flags."""
    return LungDemandSignals(
        growbox_id=growbox_id,
        is_lights_on=is_lights_on,
        lung_metrics=lung_metrics,
        window_open=window_open,
        need_cooling=need_cooling,
        need_heating=need_heating,
        need_drying=need_drying,
        need_humidifying=need_humidifying,
        mold_risk=mold_risk,
        dehum_heat_blocked=dehum_heat_blocked,
        cooling_saturated=cooling_saturated,
        drying_saturated=drying_saturated,
        high_temp_override=high_temp_override,
        dry_cooling_constrained=dry_cooling_constrained,
        cooling_vs_humidity_share=cooling_vs_humidity_share,
        temp_err=temp_err,
        dt_seconds=dt_seconds,
        effective_temp_band=effective_temp_band,
        suppress_room_heat=suppress_room_heat,
        suppress_room_cool=suppress_room_cool,
        has_tent_heater=has_tent_heater,
        has_tent_humidifier=has_tent_humidifier,
        tent_humidifier_blocked=tent_humidifier_blocked,
        vpd_err=vpd_err,
        rh_deficit=rh_deficit,
        co2_ppm=co2_ppm,
    )


def _cmds_by_id(arb: LungRoomArbitrationResult) -> dict[str, ActuatorCommand]:
    """Index arbitration commands by ``actuator_id`` while asserting no duplicate entity IDs."""
    indexed = {cmd.actuator_id: cmd for cmd in arb.commands}
    assert len(indexed) == len(arb.commands)
    return indexed


def _cmds_by_role(arb: LungRoomArbitrationResult) -> dict[ActuatorRole, ActuatorCommand]:
    """Index arbitration commands by ``ActuatorRole`` while asserting unique roles."""
    indexed = {cmd.role: cmd for cmd in arb.commands}
    assert len(indexed) == len(arb.commands)
    return indexed


def test_multi_tent_lung_room_arbiter_conflict_resolution() -> None:
    """Late-Flower / Drying dehumidification outranks Seedling/Veg humidification in shared room."""
    targets = SharedLungRoomTargets(
        ventilation_id="select.meltem",
        dehumidifier_id="switch.room_dehum",
        humidifier_id="humidifier.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_heat",
        shading_cover_ids=("cover.south_window",),
    )

    veg_demand = LungRoomDemand(
        growbox_id="tent_veg",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        request_heat=True,
        throttle_ventilation=True,
        max_room_rh_pct=64.0,
    )
    flower_demand = LungRoomDemand(
        growbox_id="tent_late_flower",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ventilation_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_dehumidify=True,
        request_cool=True,
        desired_ventilation_pct=75.0,
        close_shading=True,
        max_room_rh_pct=58.0,
    )

    arb = arbitrate_lung_room([veg_demand, flower_demand], targets)
    assert arb == arbitrate_lung_room([flower_demand, veg_demand], targets)
    assert arb.all_standby is False
    assert arb.status is LungRoomStatus.DEHUMIDIFYING
    assert arb.winning_growbox_id == "tent_late_flower"
    assert arb.moisture_winner_id == "tent_late_flower"
    assert arb.thermal_winner_id == "tent_late_flower"
    assert arb.ventilation_winner_id == "tent_late_flower"
    assert arb.effective_max_room_rh_pct == 58.0
    cmds = _cmds_by_role(arb)
    assert cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
    assert cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert cmds[ActuatorRole.COOLER].turn_on is True
    assert cmds[ActuatorRole.HEATER].turn_on is False
    assert cmds[ActuatorRole.ROOM_VENTILATION].turn_on is True
    assert cmds[ActuatorRole.SHADING_COVER].turn_on is True
    assert cmds[ActuatorRole.SHADING_COVER].level_pct == pytest.approx(85.0)
    assert cmds[ActuatorRole.SHADING_COVER].reason_key == "solar_heat_gain_shading"

    # Single veg tent alone gets humidification + ventilation throttle + open shading
    veg_only = arbitrate_lung_room([veg_demand], targets)
    assert veg_only.transient_ventilation_throttled is True
    veg_cmds = _cmds_by_role(veg_only)
    assert veg_cmds[ActuatorRole.HUMIDIFIER].turn_on is True
    assert veg_cmds[ActuatorRole.ROOM_VENTILATION].turn_on is False
    assert veg_cmds[ActuatorRole.SHADING_COVER].turn_on is False
    assert veg_cmds[ActuatorRole.SHADING_COVER].level_pct == pytest.approx(0.0)
    assert veg_cmds[ActuatorRole.SHADING_COVER].reason_key == "shading_open"

    # MANUAL mode participates as active control just like AUTOPILOT
    manual_arb = arbitrate_lung_room(
        [replace(veg_demand, operating_mode=OperatingMode.MANUAL)], targets
    )
    assert manual_arb.all_standby is False
    assert manual_arb.status is LungRoomStatus.HUMIDIFYING

    # Open window pauses all active room conditioning
    win_open = _make_demand(growbox_id="tent_veg", window_open=True, request_heat=True)
    arb_win = arbitrate_lung_room([win_open], targets)
    assert arb_win.window_open_paused is True
    assert arb_win.status is LungRoomStatus.PAUSED_WINDOW_OPEN
    assert all(not c.turn_on for c in arb_win.commands)

    # All tents in Standby / Advisor -> all_standby=True; empty demands fall back to default RH
    adv_only = _make_demand(
        growbox_id="tent_adv",
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.LATE_FLOWER,
    )
    arb_stby = arbitrate_lung_room([adv_only], targets)
    assert arb_stby.all_standby is True
    assert arb_stby.status is LungRoomStatus.STANDBY
    assert arb_stby.commands == ()

    arb_adv_win_only = arbitrate_lung_room([replace(adv_only, window_open=True)], targets)
    assert arb_adv_win_only.all_standby is True
    assert arb_adv_win_only.window_open_paused is True
    assert arb_adv_win_only.status is LungRoomStatus.PAUSED_WINDOW_OPEN
    assert arb_adv_win_only.commands == ()

    arb_empty = arbitrate_lung_room((), targets)
    assert arb_empty.all_standby is True
    assert arb_empty.status is LungRoomStatus.STANDBY
    assert arb_empty.effective_max_room_rh_pct == pytest.approx(DEFAULT_LUNG_ROOM_MAX_RH_PCT)
    assert arb_empty.commands == ()


def test_shared_single_climate_entity_arbiter_cooling_heating_and_idle() -> None:
    """Single shared climate.* entity (cooler_id == heater_id) emits one conflict-free command."""
    shared_targets = SharedLungRoomTargets(
        ventilation_id="select.meltem",
        cooler_id="climate.room_split",
        heater_id="climate.room_split",
    )

    # Heating demand emits single HEATER command with preset_mode="heat"
    heat_arb = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_heat=True,
            )
        ],
        shared_targets,
    )
    clim_cmds = [c for c in heat_arb.commands if c.actuator_id == "climate.room_split"]
    assert len(clim_cmds) == 1
    assert clim_cmds[0].turn_on is True
    assert clim_cmds[0].role is ActuatorRole.HEATER
    assert clim_cmds[0].preset_mode == "heat"

    # Cooling demand emits single COOLER command with preset_mode="cool"
    cool_arb = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                ventilation_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_cool=True,
                desired_ventilation_pct=75.0,
            ),
            LungRoomDemand(
                growbox_id="tent_2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.SEEDLING,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                throttle_ventilation=True,
            ),
        ],
        shared_targets,
    )
    cool_cmds = {c.actuator_id: c for c in cool_arb.commands}
    assert cool_cmds["climate.room_split"].turn_on is True
    assert cool_cmds["climate.room_split"].preset_mode == "cool"
    # Higher-priority P1 cooling ventilation boost outranks P3 seedling throttle!
    assert cool_cmds["select.meltem"].turn_on is True
    assert cool_cmds["select.meltem"].level_pct == 75.0

    # Idle and window_open both emit single deduplicated turn_on=False command
    idle_arb = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
            )
        ],
        shared_targets,
    )
    assert len(idle_arb.commands) == 1
    assert idle_arb.commands[0].turn_on is False

    win_arb = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                window_open=True,
            )
        ],
        shared_targets,
    )
    assert len(win_arb.commands) == 1
    assert win_arb.commands[0].turn_on is False


def test_split_authority_saturation_pre_dark_purge_co2_tending_and_arbiter_dedup() -> None:
    """Verify split cooling/drying saturation, pre-dark P1 cooling, CO2 tending, & arbiter dedup."""
    now = datetime(2026, 12, 10, 17, 50, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Drying saturated (lung room wetter AH than tent) while cooling authority is healthy
    # (lung room 18 °C vs tent 27 °C): must NOT falsely request lung-room cooling!
    dry_sat_res = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=targets,
            temp_c=27.0,
            rh_pct=56.0,
            lung_temp_c=18.0,
            lung_rh_pct=95.0,
            actuators=full_actuators(now),
        )
    )
    assert dry_sat_res.lung_room_demand is not None
    assert dry_sat_res.lung_room_demand.request_cool is False
    assert dry_sat_res.lung_room_demand.request_dehumidify is True

    # Cooling saturated (lung room warm 26.5 °C, dry 25% RH) while drying authority is healthy:
    # must request lung-room cooling, NOT lung-room dehumidifying!
    cool_sat_res = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=targets,
            temp_c=27.0,
            rh_pct=54.0,
            lung_temp_c=26.5,
            lung_rh_pct=25.0,
            actuators=full_actuators(now),
        )
    )
    assert cool_sat_res.lung_room_demand is not None
    assert cool_sat_res.lung_room_demand.request_cool is True
    assert cool_sat_res.lung_room_demand.request_dehumidify is False

    # 2) Pre-dark purge (17:50 with 06:00-18:00 schedule):
    # Strong cooling (30.5 °C) isn't capped at 70%, and P1 thermal override (38 °C) outranks P2
    pre_dark_warm = evaluate_tick(
        make_tick(
            now,
            targets=targets,
            temp_c=30.5,
            rh_pct=48.0,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
            actuators=full_actuators(now),
        )
    )
    exh_warm = next(c for c in pre_dark_warm.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_warm.level_pct == 100.0
    assert exh_warm.reason_key == "pre_dark_purge"

    pre_dark_hot = evaluate_tick(
        make_tick(
            now,
            targets=targets,
            temp_c=38.0,
            rh_pct=48.0,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
            actuators=full_actuators(now),
        )
    )
    exh_cmd = next(c for c in pre_dark_hot.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_cmd.level_pct == 100.0
    assert exh_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Negative power_w reading during maintenance pause must not decrement run energy
    heater_just_on = ActuatorStateSnapshot(
        "heater.tent",
        ActuatorRole.HEATER,
        True,
        power_w=-5.0,
        last_changed_at=now - timedelta(seconds=10),
    )
    tend_res = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=targets,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=(heater_just_on,),
            counters=PersistentCounters(
                energy=EnergyCounters(energy_kwh_current_run=1.0),
                last_tick_utc=now - timedelta(seconds=60),
            ),
            maintenance_pause_until=now + timedelta(minutes=10),
        )
    )
    assert tend_res.status is ControllerStatus.PAUSED_MAINTENANCE
    # Negative power_w reading must not decrement run energy
    assert tend_res.counters.energy.energy_kwh_current_run == pytest.approx(1.0)

    # 4) Monitor-only tent (no exhaust fan) does not falsely report COOLING_PASSIVE
    monitor_hot = evaluate_tick(
        make_tick(now, local_time=time(12, 0), targets=targets, temp_c=28.0, rh_pct=45.0)
    )
    assert monitor_hot.status is not ControllerStatus.COOLING_PASSIVE

    # 5) Arbiter: STANDBY tent does not lower active max_room_rh_pct; shared entity across
    # dehumidifier + cooler deduplicates to one winning command; advisor window_open pauses room!
    shared_multi = SharedLungRoomTargets(
        dehumidifier_id="climate.room_combo",
        cooler_id="climate.room_combo",
        heater_id="climate.room_combo",
    )
    arb_dedup = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_active",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                max_room_rh_pct=62.0,
            ),
            LungRoomDemand(
                growbox_id="tent_standby",
                operating_mode=OperatingMode.STANDBY,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                max_room_rh_pct=48.0,
            ),
        ],
        shared_multi,
    )
    assert arb_dedup.effective_max_room_rh_pct == 62.0
    assert len(arb_dedup.commands) == 1
    assert arb_dedup.commands[0].turn_on is True
    assert arb_dedup.commands[0].preset_mode == "cool"

    # Both dehumidify (P1) and cool (P3) requested on same entity -> P1 dehumidify wins!
    arb_prio = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_cool",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
            ),
            LungRoomDemand(
                growbox_id="tent_mold",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_dehumidify=True,
            ),
        ],
        shared_multi,
    )
    assert len(arb_prio.commands) == 1
    assert arb_prio.commands[0].role is ActuatorRole.DEHUMIDIFIER

    # Advisor tent detecting open room window pauses active Autopilot room conditioning
    arb_adv_win = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_auto",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
            ),
            LungRoomDemand(
                growbox_id="tent_adv",
                operating_mode=OperatingMode.ADVISOR,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                window_open=True,
            ),
        ],
        shared_multi,
    )
    assert arb_adv_win.window_open_paused is True
    assert all(not c.turn_on for c in arb_adv_win.commands)


def test_lung_room_comfort_temperature_guardrails_and_arbiter_clamping() -> None:
    """Verify min/max Lung-Room comfort temperature bounds, P1 mold precedence, & arbitration."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    bedroom_cfg = ControllerConfig(lung_room_min_temp_c=20.0, lung_room_max_temp_c=22.0)

    # 1) Bedroom already at 19.5 °C (<= 20.0 °C floor) with cold outdoor air (10 °C):
    # tent wants cooling/dehum (P3), yet bedroom must NOT be chilled further!
    res_floor = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.5,
            rh_pct=58.0,
            lung_temp_c=19.5,
            lung_rh_pct=55.0,
            outdoor_temp_c=10.0,
            outdoor_rh_pct=50.0,
            config=bedroom_cfg,
        )
    )
    assert res_floor.lung_room_demand is not None
    assert res_floor.lung_room_demand.request_cool is False
    assert res_floor.lung_room_demand.desired_ventilation_pct is None

    # 2) Bedroom at 21.5 °C (> 20.0 °C floor), cooling saturated: target clamped >= 20.0 °C
    # DRYING 18-20 °C -> low-1.5 = 16.5, clamped to bedroom comfort floor 20.0 °C
    res_cool_clamp = evaluate_tick(
        make_tick(
            now,
            phase=GrowthPhase.DRYING,
            temp_c=22.0,
            rh_pct=56.0,
            lung_temp_c=21.5,
            lung_rh_pct=52.0,
            config=bedroom_cfg,
        )
    )
    assert res_cool_clamp.lung_room_demand is not None
    assert res_cool_clamp.lung_room_demand.request_cool is True
    assert res_cool_clamp.lung_room_demand.target_room_temp_c == pytest.approx(20.0)

    # 3) P1 room_mold_breach (72% RH) STILL overrides P4 comfort floor to protect walls!
    res_mold = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=25.0,
            rh_pct=55.0,
            lung_temp_c=19.5,
            lung_rh_pct=72.0,
            outdoor_temp_c=10.0,
            outdoor_rh_pct=50.0,
            config=bedroom_cfg,
        )
    )
    assert res_mold.lung_room_demand is not None
    assert res_mold.lung_room_demand.room_mold_breach is True
    assert res_mold.lung_room_demand.desired_ventilation_pct == pytest.approx(100.0)

    # 4) Room >= 22.0 °C ceiling blocks active heating; at 20.5 °C target clamps <= 22.0 °C
    res_heat_blocked = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=22.0,
            rh_pct=50.0,
            lung_temp_c=22.5,
            lung_rh_pct=48.0,
            config=bedroom_cfg,
        )
    )
    assert res_heat_blocked.lung_room_demand is not None
    assert res_heat_blocked.lung_room_demand.request_heat is False

    res_heat_clamp = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=21.0,
            rh_pct=50.0,
            lung_temp_c=20.5,
            lung_rh_pct=48.0,
            config=bedroom_cfg,
        )
    )
    assert res_heat_clamp.lung_room_demand is not None
    assert res_heat_clamp.lung_room_demand.request_heat is True
    assert res_heat_clamp.lung_room_demand.target_room_temp_c == pytest.approx(22.0)

    # 5) Multi-tent arbiter enforces the strictest shared comfort band
    arb_cool = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.DRYING,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=17.0,
                min_room_temp_c=16.0,
                max_room_temp_c=26.0,
            ),
            LungRoomDemand(
                growbox_id="t2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                min_room_temp_c=20.0,
                max_room_temp_c=22.0,
            ),
        ],
        SharedLungRoomTargets(cooler_id="climate.room", heater_id="climate.room"),
    )
    assert arb_cool.commands[0].level_pct == pytest.approx(20.0)


def test_lung_room_kwl_ventilation_bounds_and_p1_mold_override() -> None:
    """Verify configurable KWL min/max bounds, hygienic throttle floor, and P1 mold override."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)  # wants humidification when dry
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # wants cooling/dehum when warm
    kwl_cfg = ControllerConfig(
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=55.0,
    )

    # 1) Throttling for humidification keeps hygienic KWL floor (20%, turn_on=True) instead of 0%
    res_throttle = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=24.5,
            rh_pct=35.0,
            lung_temp_c=22.0,
            lung_rh_pct=42.0,
            outdoor_temp_c=14.0,
            outdoor_rh_pct=45.0,
            config=kwl_cfg,
        )
    )
    assert res_throttle.lung_room_demand is not None
    assert res_throttle.lung_room_demand.throttle_ventilation is True
    assert res_throttle.lung_room_demand.desired_ventilation_pct == pytest.approx(20.0)
    arb_throttle = arbitrate_lung_room(
        [res_throttle.lung_room_demand],
        SharedLungRoomTargets(ventilation_id="fan.kwl", humidifier_id="hum.room"),
    )
    vent_throttle_cmd = next(
        c for c in arb_throttle.commands if c.role is ActuatorRole.ROOM_VENTILATION
    )
    assert arb_throttle.transient_ventilation_throttled is True
    assert vent_throttle_cmd.turn_on is True
    assert vent_throttle_cmd.level_pct == pytest.approx(20.0)
    assert vent_throttle_cmd.limit == LimitInfo(
        kind="lung_room_cap", unconstrained_pct=0.0, applied_pct=20.0
    )

    # 2) P3 cooling/dehum boost respects comfort ceiling max_room_ventilation_pct (55%)
    res_p3 = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.5,
            rh_pct=58.0,
            lung_temp_c=22.0,
            lung_rh_pct=52.0,
            outdoor_temp_c=14.0,
            outdoor_rh_pct=45.0,
            config=kwl_cfg,
        )
    )
    assert res_p3.lung_room_demand is not None
    assert res_p3.lung_room_demand.desired_ventilation_pct == pytest.approx(55.0)
    arb_p3 = arbitrate_lung_room(
        [res_p3.lung_room_demand],
        SharedLungRoomTargets(ventilation_id="fan.kwl"),
    )
    vent_p3_cmd = next(c for c in arb_p3.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert vent_p3_cmd.level_pct == pytest.approx(55.0)
    assert vent_p3_cmd.limit == LimitInfo(
        kind="lung_room_cap", unconstrained_pct=100.0, applied_pct=55.0
    )

    # 3) P1 room_mold_breach overrides max_room_ventilation_pct up to 100%
    res_p1 = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.5,
            rh_pct=55.0,
            lung_temp_c=22.0,
            lung_rh_pct=72.0,
            outdoor_temp_c=14.0,
            outdoor_rh_pct=45.0,
            config=kwl_cfg,
        )
    )
    assert res_p1.lung_room_demand is not None
    assert res_p1.lung_room_demand.room_mold_breach is True
    assert res_p1.lung_room_demand.desired_ventilation_pct == pytest.approx(100.0)
    arb_p1 = arbitrate_lung_room(
        [res_p1.lung_room_demand],
        SharedLungRoomTargets(ventilation_id="fan.kwl"),
    )
    vent_p1_cmd = next(c for c in arb_p1.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert vent_p1_cmd.level_pct == pytest.approx(100.0)
    assert vent_p1_cmd.limit is None


def test_lung_room_quiet_hours_and_p1_mold_override() -> None:
    """Verify Lung-Room quiet hours cap KWL, pause appliances, hold covers, and yield to P1."""
    now = datetime(2026, 7, 15, 23, 30, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Controller emits quiet-hours metadata inside window (22:00-07:00)
    quiet_cfg = ControllerConfig(
        lung_room_quiet_hours_enabled=True,
        lung_room_quiet_hours_start=time(22, 0),
        lung_room_quiet_hours_end=time(7, 0),
        lung_room_quiet_max_ventilation_pct=25.0,
        lung_room_quiet_pause_appliances=True,
        max_room_ventilation_pct=75.0,
    )
    tick_res = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=28.0,
            rh_pct=62.0,
            lung_temp_c=27.5,
            lung_rh_pct=55.0,
            outdoor_temp_c=25.0,
            outdoor_rh_pct=45.0,
            config=quiet_cfg,
        )
    )
    assert tick_res.lung_room_demand is not None
    assert tick_res.lung_room_demand.quiet_hours_active is True
    assert tick_res.lung_room_demand.quiet_max_room_ventilation_pct == 25.0
    assert tick_res.lung_room_demand.quiet_pause_appliances is True

    # 2) Arbiter caps P3 KWL boost to 25%, pauses P3 dehumidifier/climate, and holds shading covers
    targets_all = SharedLungRoomTargets(
        ventilation_id="select.meltem",
        dehumidifier_id="switch.room_dehum",
        humidifier_id="switch.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_ac",
        shading_cover_ids=("cover.bedroom_blind",),
    )
    p3_quiet_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
        request_cool=True,
        close_shading=True,
        desired_ventilation_pct=75.0,
        max_room_ventilation_pct=75.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=25.0,
        quiet_pause_appliances=True,
    )
    arb_quiet = arbitrate_lung_room((p3_quiet_demand,), targets_all)
    assert arb_quiet.quiet_hours_active is True
    cmds_q = _cmds_by_id(arb_quiet)
    assert cmds_q["select.meltem"].turn_on is True
    assert cmds_q["select.meltem"].level_pct == 25.0
    assert cmds_q["select.meltem"].reason_key == "arbiter_quiet_hours_cap"
    assert cmds_q["select.meltem"].limit == LimitInfo(
        kind="quiet_hours", unconstrained_pct=75.0, applied_pct=25.0
    )
    assert cmds_q["switch.room_dehum"].turn_on is False
    assert cmds_q["switch.room_dehum"].reason_key == "arbiter_quiet_hours_paused"
    assert cmds_q["climate.room_ac"].turn_on is False
    assert cmds_q["climate.room_ac"].reason_key == "arbiter_quiet_hours_paused"
    # Shading covers receive NO command during quiet hours (stays stationary & silent)
    assert "cover.bedroom_blind" not in cmds_q

    # 3) Separate cooler/heater/humidifier quiet pause paths
    targets_sep = SharedLungRoomTargets(
        humidifier_id="switch.room_hum",
        cooler_id="switch.room_cool",
        heater_id="switch.room_heat",
    )
    arb_hum_heat = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                request_heat=True,
                quiet_hours_active=True,
                quiet_pause_appliances=True,
            ),
        ),
        targets_sep,
    )
    cmds_sep = {c.actuator_id: c for c in arb_hum_heat.commands}
    assert cmds_sep["switch.room_hum"].turn_on is False
    assert cmds_sep["switch.room_hum"].reason_key == "arbiter_quiet_hours_paused"
    assert cmds_sep["switch.room_heat"].turn_on is False
    assert cmds_sep["switch.room_heat"].reason_key == "arbiter_quiet_hours_paused"
    assert cmds_sep["switch.room_cool"].reason_key == "idle"

    arb_cool_sep = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                quiet_hours_active=True,
                quiet_pause_appliances=True,
            ),
        ),
        targets_sep,
    )
    cmds_cool = {c.actuator_id: c for c in arb_cool_sep.commands}
    assert cmds_cool["switch.room_cool"].turn_on is False
    assert cmds_cool["switch.room_cool"].reason_key == "arbiter_quiet_hours_paused"

    # 4) P1 room mold breach OVERRIDES P4 quiet hours (KWL 100% + dehumidifier ON)
    p1_mold_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ventilation_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_dehumidify=True,
        room_mold_breach=True,
        desired_ventilation_pct=100.0,
        max_room_ventilation_pct=75.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=25.0,
        quiet_pause_appliances=True,
    )
    arb_p1 = arbitrate_lung_room((p1_mold_demand,), targets_all)
    cmds_p1 = {c.actuator_id: c for c in arb_p1.commands}
    assert cmds_p1["select.meltem"].level_pct == 100.0
    assert cmds_p1["select.meltem"].reason_key == "arbiter_room_ventilation_boost"
    assert cmds_p1["switch.room_dehum"].turn_on is True
    assert cmds_p1["switch.room_dehum"].reason_key == "arbiter_room_dehumidify"

    # 5) P1 crop mold guard (without room_mold_breach) still overrides P4 quiet cap up to max_vent
    p1_crop_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ventilation_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_dehumidify=True,
        desired_ventilation_pct=75.0,
        max_room_ventilation_pct=75.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=25.0,
        quiet_pause_appliances=True,
    )
    arb_crop = arbitrate_lung_room((p1_crop_demand,), targets_all)
    cmds_crop = _cmds_by_id(arb_crop)
    assert cmds_crop["select.meltem"].level_pct == 75.0
    assert cmds_crop["select.meltem"].reason_key == "arbiter_room_ventilation_boost"
    assert cmds_crop["select.meltem"].limit == LimitInfo(
        kind="lung_room_cap",
        unconstrained_pct=100.0,
        applied_pct=75.0,
        safety_purge_capped=True,
    )
    assert cmds_crop["switch.room_dehum"].turn_on is True


def test_reconcile_lung_room_assist_status_reasons_and_unmet_demand() -> None:
    """Verify pure-engine Lung-Room assist reconciliation for status, reasons & unmet demand."""
    now = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=30)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)

    room_targets = SharedLungRoomTargets(
        heater_id="climate.room_trv",
        cooler_id="climate.room_ac",
        humidifier_id="switch.room_hum",
        dehumidifier_id="switch.room_dehum",
    )

    # 1) Cold tent without heater + room actively heating -> HEATING & unmet_heating preserved
    snap_cold = make_tick(
        now,
        targets=veg,
        temp_c=18.0,
        rh_pct=50.0,
        lung_temp_c=19.0,
        lung_rh_pct=50.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            unmet_demand=UnmetDemandCounters(unmet_heating_hours=1.0),
        ),
    )
    raw_cold = evaluate_tick(snap_cold, growbox_id="tent_1")
    assert raw_cold.status is ControllerStatus.OUT_OF_RANGE
    assert raw_cold.reason_key == "out_of_range_too_cold"
    assert raw_cold.counters.unmet_demand.unmet_heating_hours > 1.0

    assert raw_cold.lung_room_demand is not None
    arb_heat = arbitrate_lung_room((raw_cold.lung_room_demand,), room_targets)
    rec_heat = reconcile_lung_room_assist(
        raw_cold,
        snapshot=snap_cold,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_heat),
    )
    assert rec_heat.status is ControllerStatus.HEATING
    assert rec_heat.reason_key == "lung_room_heating_assist"
    assert rec_heat.counters.unmet_demand.unmet_heating_hours == pytest.approx(1.0)

    # 2) Same cold tent with paused room heater -> OUT_OF_RANGE + paused reason + unmet accrues
    rec_paused = reconcile_lung_room_assist(
        raw_cold,
        snapshot=snap_cold,
        assist=LungRoomAssistContext(
            targets=room_targets,
            arbitration=arb_heat,
            paused_actuator_ids=frozenset({"climate.room_trv"}),
        ),
    )
    assert rec_paused.status is ControllerStatus.OUT_OF_RANGE
    assert rec_paused.reason_key == "out_of_range_lung_room_actuator_paused"
    assert rec_paused.counters.unmet_demand.unmet_heating_hours > 1.0

    # 3) Room heater unavailable -> honest unavailable reason
    rec_unavail = reconcile_lung_room_assist(
        raw_cold,
        snapshot=snap_cold,
        assist=LungRoomAssistContext(
            targets=room_targets,
            arbitration=arb_heat,
            unavailable_actuator_ids=frozenset({"climate.room_trv"}),
        ),
    )
    assert rec_unavail.reason_key == "out_of_range_lung_room_actuator_unavailable"

    # 4) Room already at max_room_temp_c (below veg day low 22 °C) -> honest temp limit reason
    snap_temp_lim = make_tick(
        now,
        targets=veg,
        temp_c=18.0,
        rh_pct=50.0,
        lung_temp_c=21.0,
        lung_rh_pct=50.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        config=ControllerConfig(lung_room_max_temp_c=20.5),
    )
    raw_tlim = evaluate_tick(snap_temp_lim, growbox_id="tent_1")
    assert raw_tlim.lung_room_demand is not None
    arb_tlim = arbitrate_lung_room((raw_tlim.lung_room_demand,), room_targets)
    rec_tlim = reconcile_lung_room_assist(
        raw_tlim,
        snapshot=snap_temp_lim,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_tlim),
    )
    assert rec_tlim.status is ControllerStatus.OUT_OF_RANGE
    assert rec_tlim.reason_key == "out_of_range_lung_room_temp_limit"

    # 5) Dry seedling + room actively humidifying -> HUMIDIFYING & unmet_humidify preserved
    snap_dry = make_tick(
        now,
        targets=seedling,
        temp_c=24.5,
        rh_pct=45.0,
        lung_temp_c=22.0,
        lung_rh_pct=44.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            unmet_demand=UnmetDemandCounters(unmet_humidify_hours=2.0),
        ),
    )
    raw_dry = evaluate_tick(snap_dry, growbox_id="tent_1")
    assert raw_dry.status is ControllerStatus.OUT_OF_RANGE
    assert raw_dry.reason_key == "out_of_range_too_dry"
    assert raw_dry.lung_room_demand is not None
    arb_hum = arbitrate_lung_room((raw_dry.lung_room_demand,), room_targets)
    rec_hum = reconcile_lung_room_assist(
        raw_dry,
        snapshot=snap_dry,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_hum),
    )
    assert rec_hum.status is ControllerStatus.HUMIDIFYING
    assert rec_hum.reason_key == "lung_room_humidifying_assist"
    assert rec_hum.counters.unmet_demand.unmet_humidify_hours == pytest.approx(2.0)

    # 6) Dry tent blocked by Lung-Room mold guard / quiet hours / humidity limit
    arb_mold = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_2",
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.MOLD_GUARD,
    )
    assert (
        reconcile_lung_room_assist(
            raw_dry,
            snapshot=snap_dry,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_mold),
        ).reason_key
        == "out_of_range_lung_room_mold_guard"
    )

    arb_quiet = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_1",
        winning_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        effective_max_room_rh_pct=65.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "switch.room_hum",
                ActuatorRole.HUMIDIFIER,
                False,
                priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                reason_key="arbiter_quiet_hours_paused",
            ),
        ),
        status=LungRoomStatus.IDLE,
        quiet_hours_active=True,
    )
    assert (
        reconcile_lung_room_assist(
            raw_dry,
            snapshot=snap_dry,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_quiet),
        ).reason_key
        == "out_of_range_lung_room_quiet_hours"
    )

    snap_rh_lim = make_tick(
        now,
        targets=seedling,
        temp_c=24.5,
        rh_pct=45.0,
        lung_temp_c=22.0,
        lung_rh_pct=62.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        config=ControllerConfig(lung_room_max_rh_pct=62.0),
    )
    raw_rh_lim = evaluate_tick(snap_rh_lim, growbox_id="tent_1")
    arb_idle = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.IDLE,
    )
    assert (
        reconcile_lung_room_assist(
            raw_rh_lim,
            snapshot=snap_rh_lim,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_idle),
        ).reason_key
        == "out_of_range_lung_room_humidity_limit"
    )

    # Configured room heater idle without limit/pause/mold falls back to original_reason
    assert (
        reconcile_lung_room_assist(
            raw_cold,
            snapshot=snap_cold,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_idle),
        ).reason_key
        == "out_of_range_too_cold"
    )

    # 7) Standby returns result unchanged
    snap_standby = make_tick(
        now, operating_mode=OperatingMode.STANDBY, targets=veg, temp_c=18.0, rh_pct=50.0
    )
    raw_sb = evaluate_tick(snap_standby, growbox_id="tent_1")
    assert (
        reconcile_lung_room_assist(
            raw_sb,
            snapshot=snap_standby,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_heat),
        )
        is raw_sb
    )


def test_arbiter_dedup_p1_mutual_exclusion_thermal_override_and_quiet_isolation() -> None:
    """Verify arbiter priority safety, P1 mutual exclusion, thermal override, and quiet isolation."""
    now = datetime(2026, 7, 15, 23, 30, tzinfo=UTC)

    # deduplicate_commands never lets P3 turn_on=True override a P1 safety cutoff
    dedup = deduplicate_commands(
        (
            ActuatorCommand(
                "climate.combo",
                ActuatorRole.DEHUMIDIFIER,
                False,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="mutual_exclusion_guard",
            ),
            ActuatorCommand(
                "climate.combo",
                ActuatorRole.COOLER,
                True,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_cool",
            ),
        )
    )
    assert len(dedup) == 1
    assert dedup[0].turn_on is False
    assert dedup[0].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    dedup_rev = deduplicate_commands(
        (
            ActuatorCommand(
                "climate.combo",
                ActuatorRole.COOLER,
                True,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_cool",
            ),
            ActuatorCommand(
                "climate.combo",
                ActuatorRole.HEATER,
                False,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="mutual_exclusion_guard",
            ),
        )
    )
    assert len(dedup_rev) == 1
    assert dedup_rev[0].turn_on is False
    assert dedup_rev[0].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # P1 cooling emits P1 mutual_exclusion_guard OFF on separate heater,
    # while idle moisture actuators stay at P3 (never leaking leader's P1 onto idle devices)
    sep_targets = SharedLungRoomTargets(
        dehumidifier_id="switch.room_dehum",
        humidifier_id="switch.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_heat",
    )
    p1_cool_arb = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_hot",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_cool=True,
                target_room_temp_c=20.0,
            ),
        ),
        sep_targets,
    )
    by_id = {c.actuator_id: c for c in p1_cool_arb.commands}
    assert by_id["climate.room_ac"].turn_on is True
    assert by_id["climate.room_ac"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert by_id["climate.room_heat"].turn_on is False
    assert by_id["climate.room_heat"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert by_id["climate.room_heat"].reason_key == "mutual_exclusion_guard"
    assert by_id["switch.room_dehum"].priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert by_id["switch.room_dehum"].reason_key == "idle"
    assert by_id["switch.room_hum"].priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert by_id["switch.room_hum"].reason_key == "idle"

    # Tent thermal override (> 31 °C) escalates demand to P1 and overrides quiet hours
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    hot_tick = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=33.0,
            rh_pct=50.0,
            lung_temp_c=25.0,
            lung_rh_pct=48.0,
            outdoor_temp_c=18.0,
            outdoor_rh_pct=50.0,
            config=ControllerConfig(
                lung_room_quiet_hours_enabled=True,
                lung_room_quiet_hours_start=time(22, 0),
                lung_room_quiet_hours_end=time(7, 0),
                lung_room_quiet_max_ventilation_pct=25.0,
                lung_room_quiet_pause_appliances=True,
                max_room_ventilation_pct=75.0,
            ),
        ),
        growbox_id="tent_hot",
    )
    assert hot_tick.lung_room_demand is not None
    assert hot_tick.lung_room_demand.request_cool is True
    assert hot_tick.lung_room_demand.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    hot_arb = arbitrate_lung_room(
        (hot_tick.lung_room_demand,),
        SharedLungRoomTargets(ventilation_id="fan.kwl", cooler_id="climate.room_ac"),
    )
    hot_cmds = {c.actuator_id: c for c in hot_arb.commands}
    assert hot_cmds["climate.room_ac"].turn_on is True
    assert hot_cmds["fan.kwl"].level_pct == pytest.approx(75.0)

    # P3 tent's 75% boost must not piggyback on another tent's P1 45% quiet override
    mixed_quiet = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_p1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                ventilation_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_dehumidify=True,
                desired_ventilation_pct=45.0,
                max_room_ventilation_pct=75.0,
                quiet_hours_active=True,
                quiet_max_room_ventilation_pct=25.0,
            ),
            LungRoomDemand(
                growbox_id="tent_p3",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                desired_ventilation_pct=75.0,
                max_room_ventilation_pct=75.0,
                quiet_hours_active=True,
                quiet_max_room_ventilation_pct=25.0,
            ),
        ),
        SharedLungRoomTargets(ventilation_id="fan.kwl"),
    )
    assert mixed_quiet.commands[0].level_pct == pytest.approx(45.0)


def test_arbiter_setpoint_clamping_mold_reason_preservation_and_kwl_reconciliation() -> None:
    """Verify setpoint clamping, mold-guard reason preservation, and KWL assist reconciliation."""
    now = datetime(2026, 7, 15, 23, 30, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=30)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # Target room temp is clamped into [min, max] on both sides, and dehum setpoint >= 30%
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)
    clamp_tick = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=seedling,
            temp_c=28.0,
            rh_pct=55.0,
            lung_temp_c=21.5,
            lung_rh_pct=50.0,
            config=ControllerConfig(lung_room_min_temp_c=19.0, lung_room_max_temp_c=22.0),
        ),
        growbox_id="tent_seed",
    )
    assert clamp_tick.lung_room_demand is not None
    assert clamp_tick.lung_room_demand.target_room_temp_c == pytest.approx(22.0)

    low_rh_arb = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_dry",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.DRYING,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_dehumidify=True,
                max_room_rh_pct=32.0,
            ),
        ),
        SharedLungRoomTargets(dehumidifier_id="humidifier.room_dehum"),
    )
    assert low_rh_arb.commands[0].level_pct == pytest.approx(30.0)

    # Lung-Room MOLD_GUARD must not mask thermal unassisted reasons (too_cold)
    snap_cold_lim = make_tick(
        now,
        local_time=time(12, 0),
        targets=veg,
        temp_c=18.0,
        rh_pct=50.0,
        lung_temp_c=21.0,
        lung_rh_pct=72.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        config=ControllerConfig(lung_room_max_temp_c=20.5),
    )
    raw_cold_lim = evaluate_tick(snap_cold_lim, growbox_id="tent_1")
    arb_mold_only = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_1",
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.MOLD_GUARD,
    )
    rec_cold_lim = reconcile_lung_room_assist(
        raw_cold_lim,
        snapshot=snap_cold_lim,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(heater_id="climate.room_trv"),
            arbitration=arb_mold_only,
        ),
    )
    assert rec_cold_lim.reason_key == "out_of_range_lung_room_temp_limit"

    # Active KWL ventilation boost counts as dehum assist & rolls back unmet_demand
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    snap_humid = make_tick(
        now,
        local_time=time(12, 0),
        targets=flower,
        temp_c=24.0,
        rh_pct=68.0,
        lung_temp_c=24.0,
        lung_rh_pct=66.0,
        outdoor_temp_c=12.0,
        outdoor_rh_pct=45.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            unmet_demand=UnmetDemandCounters(unmet_dehumidify_hours=1.5),
        ),
    )
    raw_humid = evaluate_tick(snap_humid, growbox_id="tent_fl")
    assert raw_humid.status is ControllerStatus.OUT_OF_RANGE
    assert raw_humid.reason_key == "out_of_range_too_humid"
    assert raw_humid.lung_room_demand is not None
    kwl_targets = SharedLungRoomTargets(ventilation_id="fan.kwl")
    arb_kwl = arbitrate_lung_room((raw_humid.lung_room_demand,), kwl_targets)
    rec_kwl = reconcile_lung_room_assist(
        raw_humid,
        snapshot=snap_humid,
        assist=LungRoomAssistContext(targets=kwl_targets, arbitration=arb_kwl),
    )
    assert rec_kwl.status is ControllerStatus.DEHUMIDIFYING
    assert rec_kwl.reason_key == "lung_room_dehumidifying_assist"
    assert rec_kwl.counters.unmet_demand.unmet_dehumidify_hours == pytest.approx(1.5)

    # Odor-negative-pressure-only KWL command must NOT count as dehumidification assist
    arb_odor_only = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_fl",
        winning_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "fan.kwl",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=20.0,
                secondary_level_pct=30.0,
                priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                reason_key="arbiter_odor_negative_pressure",
            ),
        ),
        status=LungRoomStatus.IDLE,
    )
    rec_odor = reconcile_lung_room_assist(
        raw_humid,
        snapshot=snap_humid,
        assist=LungRoomAssistContext(targets=kwl_targets, arbitration=arb_odor_only),
    )
    assert rec_odor.status is ControllerStatus.OUT_OF_RANGE
    assert rec_odor.counters.unmet_demand.unmet_dehumidify_hours > 1.5


def test_lung_room_conflict_balancing_ac_preference_cold_dehum_and_sibling_attribution() -> None:
    """Verify Case A/B/E Lung-Room coupling, KWL middle ground, room saturation, and siblings."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(minutes=20)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # Case A in Lung Room: Warm & dry tent constrained by dry intake triggers early req_cool
    snap_conflict = make_tick(
        now,
        targets=veg,
        temp_c=29.2,
        rh_pct=48.0,
        lung_temp_c=24.5,
        lung_rh_pct=34.0,
        outdoor_temp_c=18.0,
        outdoor_rh_pct=35.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0),),
        counters=PersistentCounters(last_tick_utc=prev),
        config=ControllerConfig(min_room_ventilation_pct=20.0, max_room_ventilation_pct=80.0),
    )
    tick_a = evaluate_tick(snap_conflict, growbox_id="tent_veg")
    assert tick_a.lung_room_demand is not None
    assert tick_a.lung_room_demand.request_cool is True
    assert tick_a.lung_room_demand.request_humidify is True
    assert tick_a.lung_room_demand.cooling_vs_humidity_share is not None
    assert tick_a.lung_room_demand.cooling_vs_humidity_share >= 0.35

    # With closed-loop room AC: AC cools while KWL stays throttled to preserve humidity!
    targets_with_ac = SharedLungRoomTargets(
        ventilation_id="fan.kwl",
        cooler_id="climate.room_ac",
        humidifier_id="hum.room",
    )
    arb_with_ac = arbitrate_lung_room((tick_a.lung_room_demand,), targets_with_ac)
    ac_vent = next(c for c in arb_with_ac.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert ac_vent.reason_key == "arbiter_throttle_for_humidification"
    assert ac_vent.level_pct == pytest.approx(20.0)
    assert any(c.role is ActuatorRole.COOLER and c.turn_on for c in arb_with_ac.commands)

    # Without room AC: KWL blends to a balanced middle speed (with odor negative pressure too)
    targets_kwl_only = SharedLungRoomTargets(
        ventilation_id="fan.kwl",
        humidifier_id="hum.room",
        has_separate_extract_fan=True,
        odor_negative_pressure_enabled=True,
        odor_negative_pressure_offset_pct=10.0,
    )
    flower_conflict_demand = LungRoomDemand(
        growbox_id="tent_fl",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        request_humidify=True,
        throttle_ventilation=True,
        desired_ventilation_pct=20.0,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=80.0,
        cooling_vs_humidity_share=0.75,
    )
    arb_balanced = arbitrate_lung_room((flower_conflict_demand,), targets_kwl_only)
    bal_vent = next(c for c in arb_balanced.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert bal_vent.reason_key == "arbiter_balanced_cool_humidify"
    assert 20.0 < (bal_vent.level_pct or 0.0) <= 56.0
    assert bal_vent.secondary_level_pct is not None
    assert bal_vent.secondary_level_pct > (bal_vent.level_pct or 0.0)

    # When quiet ceiling equals min_vent, balanced blend falls back to throttle cleanly
    quiet_floor_demand = LungRoomDemand(
        growbox_id="tent_fl",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        request_humidify=True,
        throttle_ventilation=True,
        desired_ventilation_pct=20.0,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=80.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=20.0,
        cooling_vs_humidity_share=0.75,
    )
    arb_quiet_floor = arbitrate_lung_room((quiet_floor_demand,), targets_kwl_only)
    assert arb_quiet_floor.transient_ventilation_throttled is True

    # Reconciling room humidification & AC assist rolls back unmet cooling/humidify demand
    rec_sat = reconcile_lung_room_assist(
        tick_a,
        snapshot=snap_conflict,
        assist=LungRoomAssistContext(targets=targets_with_ac, arbitration=arb_with_ac),
    )
    assert rec_sat.counters.unmet_demand.unmet_cooling_hours == pytest.approx(
        snap_conflict.counters.unmet_demand.unmet_cooling_hours
    )
    assert rec_sat.counters.unmet_demand.unmet_humidify_hours == pytest.approx(
        snap_conflict.counters.unmet_demand.unmet_humidify_hours
    )

    # Case B in Lung Room: unrecovered ventilation (NONE) defers cold outdoor air when room
    # dehumidifier handles P3 drying alongside heating, and caps at mid-speed without a dehum.
    snap_cold_wet = make_tick(
        now,
        targets=veg,
        temp_c=21.0,
        rh_pct=67.0,
        lung_temp_c=20.5,
        lung_rh_pct=66.0,
        outdoor_temp_c=12.0,
        outdoor_rh_pct=45.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        config=ControllerConfig(
            lung_room_max_rh_pct=70.0,
            lung_room_ventilation_recovery_type=VentilationRecoveryType.NONE,
            min_room_ventilation_pct=20.0,
            max_room_ventilation_pct=80.0,
        ),
    )
    tick_b = evaluate_tick(snap_cold_wet, growbox_id="tent_veg")
    assert tick_b.lung_room_demand is not None
    assert tick_b.lung_room_demand.heat_vs_dehum_cold_outdoor is True

    arb_b_with_dehum = arbitrate_lung_room(
        (tick_b.lung_room_demand,),
        SharedLungRoomTargets(ventilation_id="fan.kwl", dehumidifier_id="dehum.room"),
    )
    assert not any(c.role is ActuatorRole.ROOM_VENTILATION for c in arb_b_with_dehum.commands)
    assert any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in arb_b_with_dehum.commands)

    arb_b_no_dehum = arbitrate_lung_room(
        (tick_b.lung_room_demand,),
        SharedLungRoomTargets(ventilation_id="fan.kwl"),
    )
    b_vent = next(c for c in arb_b_no_dehum.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert b_vent.level_pct == pytest.approx(56.0)

    # Case E: Multi-tent sibling preemption sets sibling_priority reason & shared conflict key
    snap_dry_tent = make_tick(
        now,
        phase=GrowthPhase.SEEDLING,
        temp_c=24.5,
        rh_pct=45.0,
        lung_temp_c=22.0,
        lung_rh_pct=44.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
    )
    raw_dry = evaluate_tick(snap_dry_tent, growbox_id="tent_veg")
    arb_sibling = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_flower",
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.DEHUMIDIFYING,
    )
    rec_sib = reconcile_lung_room_assist(
        raw_dry,
        snapshot=snap_dry_tent,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(humidifier_id="hum.room"),
            arbitration=arb_sibling,
        ),
    )
    assert rec_sib.status is ControllerStatus.OUT_OF_RANGE
    assert rec_sib.reason_key == "out_of_range_lung_room_sibling_priority"
    assert rec_sib.climate_conflict == "shared_lung_room_priority"


def test_lung_room_cooling_and_dehumidification_demand_latches() -> None:
    """Verify Lung-Room cooling & dehumidification latches hold until tent recovers or target hits."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 21-25, base cool = 19.5 °C
    exh = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 50.0),)

    # 1) Cooling demand latch: tent 26.0 °C, room 25.2 °C (delta = 0.8 K <= 1.2 K -> saturated)
    t1 = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.0,
            rh_pct=50.0,
            lung_temp_c=25.2,
            lung_rh_pct=48.0,
            actuators=exh,
        )
    )
    assert t1.lung_room_demand is not None
    assert t1.lung_room_demand.request_cool is True
    assert t1.counters.climate_loop.lung_cool_assist_latched is True

    # Room cools to 23.5 °C (delta = 2.5 K > 1.2 K), tent still 26.0 °C -> latch holds request_cool
    t2 = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=flower,
            temp_c=26.0,
            rh_pct=50.0,
            lung_temp_c=23.5,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=t1.counters,
        )
    )
    assert t2.lung_room_demand is not None
    assert t2.lung_room_demand.request_cool is True
    assert t2.counters.climate_loop.lung_cool_assist_latched is True

    # Tent recovers inside band (24.5 °C) -> latch releases cleanly!
    t3 = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=t2.counters,
        )
    )
    assert t3.lung_room_demand is not None
    assert t3.lung_room_demand.request_cool is False
    assert t3.counters.climate_loop.lung_cool_assist_latched is False

    # 2) Dehumidification demand latch: tent 23.0 °C / 58% RH, room 23.0 °C / 57% RH
    d1 = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=23.0,
            rh_pct=58.0,
            lung_temp_c=23.0,
            lung_rh_pct=57.0,
            actuators=exh,
        )
    )
    assert d1.lung_room_demand is not None
    assert d1.lung_room_demand.request_dehumidify is True
    assert d1.counters.climate_loop.lung_dehum_assist_latched is True

    # Room dries to 53% RH while tent stays 58% RH -> latch holds dehum assist
    d2 = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=flower,
            temp_c=23.0,
            rh_pct=58.0,
            lung_temp_c=23.0,
            lung_rh_pct=53.0,
            actuators=exh,
            counters=d1.counters,
        )
    )
    assert d2.lung_room_demand is not None
    assert d2.lung_room_demand.request_dehumidify is True
    assert d2.counters.climate_loop.lung_dehum_assist_latched is True

    # Room hits dehum target RH (44% <= 45% low) -> latch releases cleanly!
    d3 = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            targets=flower,
            temp_c=23.0,
            rh_pct=58.0,
            lung_temp_c=23.0,
            lung_rh_pct=44.0,
            actuators=exh,
            counters=d2.counters,
        )
    )
    assert d3.lung_room_demand is not None
    assert d3.lung_room_demand.request_dehumidify is False
    assert d3.counters.climate_loop.lung_dehum_assist_latched is False


def test_arbiter_separate_room_appliance_cycle_guards_mutex_and_p1_bypass() -> None:
    """Verify separate room appliances honor min-on/min-off, mutual exclusion, & P1 bypass."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    sep_targets = SharedLungRoomTargets(
        dehumidifier_id="switch.room_dehum",
        humidifier_id="switch.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_heat",
    )
    recent = now - timedelta(seconds=60)
    old = now - timedelta(minutes=10)
    idle_demand = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )

    # Min-on holds recently started cooler & dehum ON when demand drops to idle
    arb_min_on = arbitrate_lung_room(
        (idle_demand,),
        sep_targets,
        actuator_states={
            "climate.room_ac": ActuatorStateSnapshot(
                "climate.room_ac", ActuatorRole.COOLER, True, 20.0, last_changed_at=recent
            ),
            "climate.room_heat": ActuatorStateSnapshot(
                "climate.room_heat", ActuatorRole.HEATER, False, last_changed_at=old
            ),
            "switch.room_dehum": ActuatorStateSnapshot(
                "switch.room_dehum", ActuatorRole.DEHUMIDIFIER, True, 55.0, last_changed_at=recent
            ),
            "switch.room_hum": ActuatorStateSnapshot(
                "switch.room_hum", ActuatorRole.HUMIDIFIER, False, last_changed_at=old
            ),
        },
        now_utc=now,
    )
    cmds_on = {c.actuator_id: c for c in arb_min_on.commands}
    assert cmds_on["climate.room_ac"].turn_on is True
    assert cmds_on["climate.room_ac"].reason_key == "min_on_cycle_guard"
    assert cmds_on["climate.room_ac"].level_pct == 20.0
    assert cmds_on["switch.room_dehum"].turn_on is True
    assert cmds_on["switch.room_dehum"].reason_key == "min_on_cycle_guard"
    assert arb_min_on.status is LungRoomStatus.DEHUMIDIFYING

    # Min-off blocks recently stopped cooler & humidifier from restarting on P3 demand
    p3_start = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        request_humidify=True,
        target_room_temp_c=20.0,
    )
    arb_min_off = arbitrate_lung_room(
        (p3_start,),
        sep_targets,
        actuator_states={
            "climate.room_ac": ActuatorStateSnapshot(
                "climate.room_ac", ActuatorRole.COOLER, False, last_changed_at=recent
            ),
            "climate.room_heat": ActuatorStateSnapshot(
                "climate.room_heat", ActuatorRole.HEATER, False, last_changed_at=old
            ),
            "switch.room_dehum": ActuatorStateSnapshot(
                "switch.room_dehum", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=old
            ),
            "switch.room_hum": ActuatorStateSnapshot(
                "switch.room_hum", ActuatorRole.HUMIDIFIER, False, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    cmds_off = {c.actuator_id: c for c in arb_min_off.commands}
    assert cmds_off["climate.room_ac"].turn_on is False
    assert cmds_off["climate.room_ac"].reason_key == "min_off_cycle_guard"
    assert cmds_off["switch.room_hum"].turn_on is False
    assert cmds_off["switch.room_hum"].reason_key == "min_off_cycle_guard"
    assert arb_min_off.status is LungRoomStatus.IDLE

    # Opposing mutual exclusion: heater held ON by min_on blocks P3 cooler; dehum blocks P3 hum
    arb_mutex = arbitrate_lung_room(
        (p3_start,),
        sep_targets,
        actuator_states={
            "climate.room_ac": ActuatorStateSnapshot(
                "climate.room_ac", ActuatorRole.COOLER, False, last_changed_at=old
            ),
            "climate.room_heat": ActuatorStateSnapshot(
                "climate.room_heat", ActuatorRole.HEATER, True, 22.0, last_changed_at=recent
            ),
            "switch.room_dehum": ActuatorStateSnapshot(
                "switch.room_dehum", ActuatorRole.DEHUMIDIFIER, True, 55.0, last_changed_at=recent
            ),
            "switch.room_hum": ActuatorStateSnapshot(
                "switch.room_hum", ActuatorRole.HUMIDIFIER, False, last_changed_at=old
            ),
        },
        now_utc=now,
    )
    cmds_mx = {c.actuator_id: c for c in arb_mutex.commands}
    assert cmds_mx["climate.room_heat"].turn_on is True
    assert cmds_mx["climate.room_heat"].reason_key == "min_on_cycle_guard"
    assert cmds_mx["climate.room_ac"].turn_on is False
    assert cmds_mx["climate.room_ac"].reason_key == "mutual_exclusion_guard"
    assert cmds_mx["switch.room_dehum"].turn_on is True
    assert cmds_mx["switch.room_hum"].turn_on is False
    assert cmds_mx["switch.room_hum"].reason_key == "mutual_exclusion_guard"

    # Mirror opposing direction: P3 heat waits while cooler is held ON by min_on
    p3_heat_dehum = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_heat=True,
        request_dehumidify=True,
    )
    arb_mutex_rev = arbitrate_lung_room(
        (p3_heat_dehum,),
        sep_targets,
        actuator_states={
            "climate.room_ac": ActuatorStateSnapshot(
                "climate.room_ac", ActuatorRole.COOLER, True, 20.0, last_changed_at=recent
            ),
            "climate.room_heat": ActuatorStateSnapshot(
                "climate.room_heat", ActuatorRole.HEATER, False, last_changed_at=old
            ),
            "switch.room_dehum": ActuatorStateSnapshot(
                "switch.room_dehum", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=old
            ),
            "switch.room_hum": ActuatorStateSnapshot(
                "switch.room_hum", ActuatorRole.HUMIDIFIER, True, 55.0, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    cmds_mxr = {c.actuator_id: c for c in arb_mutex_rev.commands}
    assert cmds_mxr["climate.room_ac"].turn_on is True
    assert cmds_mxr["climate.room_heat"].turn_on is False
    assert cmds_mxr["climate.room_heat"].reason_key == "mutual_exclusion_guard"
    assert cmds_mxr["switch.room_hum"].turn_on is True
    assert cmds_mxr["switch.room_dehum"].turn_on is False
    assert cmds_mxr["switch.room_dehum"].reason_key == "mutual_exclusion_guard"

    # P1 emergency bypasses both min_on (cuts opposing hum/heat) and min_off (starts dehum/cool)!
    p1_emerg = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_cool=True,
        request_dehumidify=True,
        room_mold_breach=True,
        target_room_temp_c=18.5,
    )
    arb_p1 = arbitrate_lung_room(
        (p1_emerg,),
        sep_targets,
        actuator_states={
            "climate.room_ac": ActuatorStateSnapshot(
                "climate.room_ac", ActuatorRole.COOLER, False, last_changed_at=recent
            ),
            "climate.room_heat": ActuatorStateSnapshot(
                "climate.room_heat", ActuatorRole.HEATER, True, 22.0, last_changed_at=recent
            ),
            "switch.room_dehum": ActuatorStateSnapshot(
                "switch.room_dehum", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=recent
            ),
            "switch.room_hum": ActuatorStateSnapshot(
                "switch.room_hum", ActuatorRole.HUMIDIFIER, True, 55.0, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    cmds_p1 = {c.actuator_id: c for c in arb_p1.commands}
    assert cmds_p1["climate.room_ac"].turn_on is True
    assert cmds_p1["climate.room_heat"].turn_on is False
    assert cmds_p1["switch.room_dehum"].turn_on is True
    assert cmds_p1["switch.room_hum"].turn_on is False

    # Single-side targets and expired min-on turn off cleanly
    arb_single = arbitrate_lung_room(
        (idle_demand,),
        SharedLungRoomTargets(humidifier_id="switch.room_hum", heater_id="climate.room_heat"),
        actuator_states={
            "switch.room_hum": ActuatorStateSnapshot(
                "switch.room_hum", ActuatorRole.HUMIDIFIER, True, 55.0, last_changed_at=recent
            ),
            "climate.room_heat": ActuatorStateSnapshot(
                "climate.room_heat", ActuatorRole.HEATER, True, 22.0, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    assert all(c.turn_on and c.reason_key == "min_on_cycle_guard" for c in arb_single.commands)

    arb_sep_expired = arbitrate_lung_room(
        (idle_demand,),
        SharedLungRoomTargets(cooler_id="climate.room_ac"),
        actuator_states={
            "climate.room_ac": ActuatorStateSnapshot(
                "climate.room_ac", ActuatorRole.COOLER, True, 20.0, last_changed_at=old
            ),
        },
        now_utc=now,
    )
    assert arb_sep_expired.commands[0].turn_on is False
    assert arb_sep_expired.commands[0].reason_key == "idle"


def test_arbiter_dual_mode_climate_cycle_guards() -> None:
    """Verify shared dual-mode climate preserves active mode during min-on & honors min-off."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    recent = now - timedelta(seconds=60)
    old = now - timedelta(minutes=10)
    p3_start = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        request_humidify=True,
        target_room_temp_c=20.0,
    )
    dual_targets = SharedLungRoomTargets(cooler_id="climate.split", heater_id="climate.split")

    arb_dual_min_on = arbitrate_lung_room(
        (p3_start,),
        dual_targets,
        actuator_states={
            "climate.split": ActuatorStateSnapshot(
                "climate.split",
                ActuatorRole.COOLER,
                True,
                22.0,
                last_changed_at=recent,
                preset_mode="heat",
            ),
        },
        now_utc=now,
    )
    assert len(arb_dual_min_on.commands) == 1
    assert arb_dual_min_on.commands[0].turn_on is True
    assert arb_dual_min_on.commands[0].preset_mode == "heat"
    assert arb_dual_min_on.commands[0].role is ActuatorRole.HEATER
    assert arb_dual_min_on.commands[0].reason_key == "min_on_cycle_guard"

    arb_dual_min_off = arbitrate_lung_room(
        (p3_start,),
        dual_targets,
        actuator_states={
            "climate.split": ActuatorStateSnapshot(
                "climate.split",
                ActuatorRole.COOLER,
                False,
                last_changed_at=recent,
            ),
        },
        now_utc=now,
    )
    assert arb_dual_min_off.commands[0].turn_on is False
    assert arb_dual_min_off.commands[0].reason_key == "min_off_cycle_guard"

    # After min_off expires, dual-mode starts cleanly; staying in same mode passes through
    arb_dual_ok = arbitrate_lung_room(
        (p3_start,),
        dual_targets,
        actuator_states={
            "climate.split": ActuatorStateSnapshot(
                "climate.split",
                ActuatorRole.COOLER,
                False,
                last_changed_at=old,
            ),
        },
        now_utc=now,
    )
    assert arb_dual_ok.commands[0].turn_on is True
    assert arb_dual_ok.commands[0].preset_mode == "cool"

    arb_dual_same = arbitrate_lung_room(
        (p3_start,),
        dual_targets,
        actuator_states={
            "climate.split": ActuatorStateSnapshot(
                "climate.split",
                ActuatorRole.COOLER,
                True,
                20.0,
                last_changed_at=recent,
                preset_mode="cool",
            ),
        },
        now_utc=now,
    )
    assert arb_dual_same.commands[0].reason_key == "arbiter_room_cool"


def test_dynamic_lung_room_cooling_setpoint_and_floors() -> None:
    """Verify rate-limited dynamic pre-cooling below room temp, floored by min/dew-point."""
    t0 = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)  # day 22-26 (base cool = 20.5 °C)
    # Use a warmer phase target (day 24-27 -> base cool 22.5 °C) with already-cool 21.0 °C room!
    hot_veg = replace(veg, day_temp_c=RangeBand(24.0, 27.0))
    exh = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),)

    # 1) Start with saturated exhaust (180 s already elapsed), tent 28.0 °C (err +1.0), room 21.0 °C
    # Base = 22.5 °C (> room 21.0 °C). Dynamic setpoint bridges idle deadband to 21.0 °C and steps
    # downward at 0.5 °C / 10 min toward 18.5 °C (max -4.0 °C offset).
    counters = PersistentCounters(
        last_tick_utc=t0,
        climate_loop=ClimateLoopState(
            pi_integral_error=40.0,
            exhaust_saturated_seconds=180.0,
        ),
    )
    setpoints: list[float] = []
    for step in range(1, 22):  # 21 min in 1-min steps
        now = t0 + timedelta(minutes=step)
        res = evaluate_tick(
            make_tick(
                now,
                local_time=time(12, step),
                targets=hot_veg,
                temp_c=28.0,
                rh_pct=55.0,
                lung_temp_c=21.0,
                lung_rh_pct=50.0,
                actuators=exh,
                counters=counters,
            )
        )
        counters = res.counters
        assert res.lung_room_demand is not None
        assert res.lung_room_demand.request_cool is True
        assert res.lung_room_demand.target_room_temp_c is not None
        setpoints.append(res.lung_room_demand.target_room_temp_c)

    # First step drops just below 21.0 °C; after 20 min it stepped ~1.0 °C deeper (rate 0.5 °C/10 min)
    assert setpoints[0] == pytest.approx(20.9, abs=0.1)
    assert setpoints[-1] <= 20.0
    assert setpoints[-1] >= 18.5
    assert counters.climate_loop.lung_cool_setpoint_offset_c > 2.0

    # 2) While tent still warm (27.1 °C, err 0.1 < 0.3), offset holds steady
    held = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=22),
            targets=hot_veg,
            temp_c=27.1,
            rh_pct=55.0,
            lung_temp_c=20.5,
            lung_rh_pct=50.0,
            actuators=exh,
            counters=counters,
        )
    )
    assert held.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(
        counters.climate_loop.lung_cool_setpoint_offset_c
    )

    # 3) Once tent returns in band (25.5 °C), offset releases slowly at 0.5 °C / 10 min
    released = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=32),
            targets=hot_veg,
            temp_c=25.5,
            rh_pct=55.0,
            lung_temp_c=20.5,
            lung_rh_pct=50.0,
            actuators=exh,
            counters=held.counters,
        )
    )
    assert released.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(
        max(0.0, held.counters.climate_loop.lung_cool_setpoint_offset_c - 0.5),
        abs=0.01,
    )

    # 4) Dew-point condensation floor: room 21.0 °C / 80% RH -> dew point ~17.4 °C -> floor ~19.9 °C
    humid_room = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=10),
            targets=hot_veg,
            temp_c=28.5,
            rh_pct=55.0,
            lung_temp_c=21.0,
            lung_rh_pct=80.0,
            actuators=exh,
            counters=PersistentCounters(
                last_tick_utc=t0,
                climate_loop=ClimateLoopState(
                    pi_integral_error=40.0,
                    exhaust_saturated_seconds=180.0,
                    lung_cool_setpoint_offset_c=4.0,
                ),
            ),
        )
    )
    assert humid_room.lung_room_demand is not None
    assert humid_room.lung_room_demand.target_room_temp_c is not None
    assert humid_room.lung_room_demand.target_room_temp_c >= 19.9

    # 5) lung_room_min_temp_c floor: min_temp = 20.0 °C -> setpoint never drops below 20.0 °C
    min_floored = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=10),
            targets=hot_veg,
            temp_c=29.0,
            rh_pct=55.0,
            lung_temp_c=21.0,
            lung_rh_pct=45.0,
            actuators=exh,
            counters=PersistentCounters(
                last_tick_utc=t0,
                climate_loop=ClimateLoopState(
                    pi_integral_error=40.0,
                    exhaust_saturated_seconds=180.0,
                    lung_cool_setpoint_offset_c=4.0,
                ),
            ),
            config=ControllerConfig(lung_room_min_temp_c=20.0),
        )
    )
    assert min_floored.lung_room_demand is not None
    assert min_floored.lung_room_demand.target_room_temp_c == pytest.approx(20.0)

    # 6) Closed-loop coupled simulation with Lung-Room AC & no tent cooler
    # EARLY_FLOWER day band is 24-25 °C -> base_cool_room_temp = 22.5 °C.
    coupled_sim = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=23.5,
        lung_rh_pct=46.0,
        include_tent_cooler=False,
        include_lung_room_ac=True,
        led_heat_c_min=1.25,
    )
    assert coupled_sim.lung_cool_request_ticks > 0
    assert coupled_sim.min_lung_cool_setpoint_c is not None
    assert coupled_sim.min_lung_cool_setpoint_c < 22.0
    assert coupled_sim.lung_ac_transitions <= 24
    assert coupled_sim.max_temp_c < 28.0


def test_staged_room_heat_hum_error_setpoint_and_outdoor_kwl_boost() -> None:
    """Verify staged room heat/hum, error-driven heat setpoint, and free outdoor heat/moisture KWL."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)  # day 24.5-25.5 °C (mid 25.0), RH 60-65
    tent_with_heat_hum = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
    )

    # 1) With tent heater + mild deficit (-0.5 °C): room heating stays staged OFF
    mild_cold = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=24.0,
            rh_pct=62.0,
            lung_temp_c=20.0,
            lung_rh_pct=50.0,
            actuators=tent_with_heat_hum,
        )
    )
    assert mild_cold.lung_room_demand is not None
    assert mild_cold.lung_room_demand.request_heat is False

    # Larger deficit (-1.5 °C) escalates to room heating with error-driven target (25.0 + 1.5 = 26.5 °C)
    # and warm outdoor air (26 °C) boosts KWL!
    deep_cold = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=23.0,
            rh_pct=62.0,
            lung_temp_c=19.0,
            lung_rh_pct=45.0,
            outdoor_temp_c=26.0,
            outdoor_rh_pct=40.0,
            actuators=tent_with_heat_hum,
            config=ControllerConfig(lung_room_max_temp_c=28.0),
        )
    )
    assert deep_cold.lung_room_demand is not None
    assert deep_cold.lung_room_demand.request_heat is True
    assert deep_cold.lung_room_demand.target_room_temp_c == pytest.approx(26.5)
    assert deep_cold.lung_room_demand.desired_ventilation_pct == pytest.approx(75.0)

    # 2) With tent humidifier + mild dry deficit (VPD err < 0.20, RH deficit < 6%): room hum staged OFF
    mild_dry = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=25.0,
            rh_pct=58.0,
            lung_temp_c=22.0,
            lung_rh_pct=48.0,
            actuators=tent_with_heat_hum,
        )
    )
    assert mild_dry.lung_room_demand is not None
    assert mild_dry.lung_room_demand.request_humidify is False

    # Severe dry deficit escalates to room hum; moist outdoor air boosts KWL (instead of throttling!)
    severe_dry = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=25.0,
            rh_pct=35.0,
            lung_temp_c=22.0,
            lung_rh_pct=35.0,
            outdoor_temp_c=22.0,
            outdoor_rh_pct=65.0,
            actuators=tent_with_heat_hum,
        )
    )
    assert severe_dry.lung_room_demand is not None
    assert severe_dry.lung_room_demand.request_humidify is True
    assert severe_dry.lung_room_demand.throttle_ventilation is False
    assert severe_dry.lung_room_demand.desired_ventilation_pct == pytest.approx(75.0)


def test_multi_tent_room_heat_cold_outdoor_guard_and_losing_cool_filter() -> None:
    """Verify room-wide cold-outdoor guard during heating and losing KWL cool-boost filter."""
    # Tent A wins thermal axis with req_heat; Tent B requests req_dehum with unrecovered cold outdoor
    tent_a_heat = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_heat=True,
        target_room_temp_c=23.0,
        thermal_error_c=2.5,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=80.0,
        cold_outdoor_unrecovered=True,
    )
    tent_b_dehum = LungRoomDemand(
        growbox_id="tent_b",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
        desired_ventilation_pct=80.0,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=80.0,
        cold_outdoor_unrecovered=True,
    )

    # With room dehumidifier: cold outdoor KWL boost deferred room-wide while room heater heats!
    arb_dehum = arbitrate_lung_room(
        (tent_a_heat, tent_b_dehum),
        SharedLungRoomTargets(
            ventilation_id="fan.kwl",
            dehumidifier_id="dehum.room",
            heater_id="climate.room_heat",
        ),
    )
    assert not any(c.role is ActuatorRole.ROOM_VENTILATION for c in arb_dehum.commands)
    assert any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in arb_dehum.commands)
    assert any(c.role is ActuatorRole.HEATER and c.turn_on for c in arb_dehum.commands)

    # Without room dehumidifier: KWL capped at mid_vent_cap (20 + 0.6*60 = 56%) instead of 80%
    arb_mid = arbitrate_lung_room(
        (tent_a_heat, tent_b_dehum),
        SharedLungRoomTargets(ventilation_id="fan.kwl", heater_id="climate.room_heat"),
    )
    kwl_mid = next(c for c in arb_mid.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert kwl_mid.level_pct == pytest.approx(56.0)

    # Losing-side cooling KWL boost dropped when thermal axis chose heating!
    tent_b_cool_loser = LungRoomDemand(
        growbox_id="tent_b",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        thermal_error_c=0.5,
        desired_ventilation_pct=80.0,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=80.0,
    )
    arb_drop = arbitrate_lung_room(
        (tent_a_heat, tent_b_cool_loser),
        SharedLungRoomTargets(
            ventilation_id="fan.kwl",
            cooler_id="climate.room_ac",
            heater_id="climate.room_heat",
        ),
    )
    assert any(c.role is ActuatorRole.HEATER and c.turn_on for c in arb_drop.commands)
    assert not any(c.role is ActuatorRole.ROOM_VENTILATION for c in arb_drop.commands)


def test_multi_tent_min_max_setpoints_and_same_tier_error_tiebreak() -> None:
    """Verify min/max same-direction setpoints and same-tier error tiebreak keeping P1 strict."""
    targets = SharedLungRoomTargets(cooler_id="climate.ac", heater_id="climate.heat")

    # 1) Same direction cooling picks min (17.5 °C), clamped by room min (16.0 °C)
    cool_pair = (
        _make_demand(
            growbox_id="t1",
            phase=GrowthPhase.LATE_FLOWER,
            request_cool=True,
            target_room_temp_c=19.5,
        ),
        _make_demand(
            growbox_id="t2",
            phase=GrowthPhase.EARLY_VEG,
            request_cool=True,
            target_room_temp_c=17.5,
        ),
    )
    arb_cool = arbitrate_lung_room(cool_pair, targets)
    assert arb_cool == arbitrate_lung_room(tuple(reversed(cool_pair)), targets)
    cool_cmd = _cmds_by_role(arb_cool)[ActuatorRole.COOLER]
    assert cool_cmd.level_pct == pytest.approx(17.5)

    # Same direction heating picks max (24.5 °C)
    heat_pair = (
        _make_demand(
            growbox_id="t1",
            phase=GrowthPhase.LATE_FLOWER,
            request_heat=True,
            target_room_temp_c=21.5,
        ),
        _make_demand(
            growbox_id="t2",
            phase=GrowthPhase.SEEDLING,
            request_heat=True,
            target_room_temp_c=24.5,
        ),
    )
    arb_heat = arbitrate_lung_room(heat_pair, targets)
    assert arb_heat == arbitrate_lung_room(tuple(reversed(heat_pair)), targets)
    heat_cmd = _cmds_by_role(arb_heat)[ActuatorRole.HEATER]
    assert heat_cmd.level_pct == pytest.approx(24.5)

    # 2) Same-tier opposing thermal: veg 3.0 °C too hot beats late-flower 0.1 °C too cold!
    err_pair = (
        _make_demand(
            growbox_id="t_flower",
            phase=GrowthPhase.LATE_FLOWER,
            request_heat=True,
            thermal_error_c=0.1,
            target_room_temp_c=22.0,
        ),
        _make_demand(
            growbox_id="t_veg",
            phase=GrowthPhase.EARLY_VEG,
            request_cool=True,
            thermal_error_c=3.0,
            target_room_temp_c=19.0,
        ),
    )
    arb_err = arbitrate_lung_room(err_pair, targets)
    assert arb_err == arbitrate_lung_room(tuple(reversed(err_pair)), targets)
    assert _cmds_by_role(arb_err)[ActuatorRole.COOLER].turn_on is True
    assert _cmds_by_role(arb_err)[ActuatorRole.HEATER].turn_on is False

    # 3) Cross-tier: P1 always dominates P3 regardless of error magnitude!
    p1_pair = (
        _make_demand(
            growbox_id="t_p1",
            phase=GrowthPhase.LATE_FLOWER,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            request_heat=True,
            thermal_error_c=0.1,
            target_room_temp_c=22.0,
        ),
        _make_demand(
            growbox_id="t_p3",
            phase=GrowthPhase.EARLY_VEG,
            request_cool=True,
            thermal_error_c=5.0,
            target_room_temp_c=18.0,
        ),
    )
    arb_p1 = arbitrate_lung_room(p1_pair, targets)
    assert arb_p1 == arbitrate_lung_room(tuple(reversed(p1_pair)), targets)
    assert _cmds_by_role(arb_p1)[ActuatorRole.HEATER].turn_on is True
    assert _cmds_by_role(arb_p1)[ActuatorRole.COOLER].turn_on is False


def test_ah_projected_room_rh_setpoints() -> None:
    """Verify room humidifier and dehumidifier setpoints project tent target AH to room temp."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    drying = resolve_effective_targets(GrowthPhase.DRYING)  # 18-20 °C (mid 19), RH 55-62 (mid 58.5)

    # Warmer room (24 °C) feeding cooler tent (19 °C / 58.5% RH target -> ~43.5% RH at 24 °C):
    # room humidifier target drops to ~43.5% instead of fixed 58.5%!
    warm_room_tick = evaluate_tick(
        make_tick(now, targets=drying, temp_c=19.0, rh_pct=45.0, lung_temp_c=24.0, lung_rh_pct=35.0)
    )
    assert warm_room_tick.lung_room_demand is not None
    assert warm_room_tick.lung_room_demand.request_humidify is True
    assert warm_room_tick.lung_room_demand.target_room_rh_pct is not None
    assert 41.0 <= warm_room_tick.lung_room_demand.target_room_rh_pct <= 46.0

    # Dehumidifier arbiter uses strictest target_room_dehum_rh_pct bounded by [30%, max_rh - 5%]
    arb_dehum = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_dehumidify=True,
                max_room_rh_pct=62.0,
                target_room_dehum_rh_pct=48.0,
            ),
            LungRoomDemand(
                growbox_id="t2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_dehumidify=True,
                max_room_rh_pct=62.0,
                target_room_dehum_rh_pct=42.5,
            ),
        ),
        SharedLungRoomTargets(dehumidifier_id="humidifier.room_dehum"),
    )
    assert arb_dehum.commands[0].level_pct == pytest.approx(42.5)


def test_co2_kwl_fresh_air_boost() -> None:
    """Verify lights-on CO2 depletion (< 400 ppm) & high CO2 (> 1200 ppm) KWL boost."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C, RH 45-55
    cfg = ControllerConfig(min_room_ventilation_pct=15.0, max_room_ventilation_pct=75.0)
    kwl_targets = SharedLungRoomTargets(ventilation_id="fan.kwl")

    # 1) Lights-on depletion (360 ppm < 400 ppm) -> gentle 50% P3 fresh-air boost
    dep_tick = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            co2_ppm=360.0,
            lung_temp_c=22.0,
            lung_rh_pct=50.0,
            outdoor_temp_c=18.0,
            outdoor_rh_pct=50.0,
            config=cfg,
        )
    )
    assert dep_tick.lung_room_demand is not None
    assert dep_tick.lung_room_demand.request_co2_ventilation is True
    assert dep_tick.lung_room_demand.desired_ventilation_pct == pytest.approx(50.0)
    arb_dep = arbitrate_lung_room((dep_tick.lung_room_demand,), kwl_targets)
    assert arb_dep.commands[0].level_pct == pytest.approx(50.0)
    assert arb_dep.commands[0].reason_key == "arbiter_co2_fresh_air_boost"
    assert arb_dep.commands[0].priority is PriorityTier.P3_AGRONOMIC_TARGET

    # 2) Lights-off low CO2 (360 ppm) does NOT trigger depletion boost
    dark_low = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 22, 0, tzinfo=UTC),
            targets=flower,
            temp_c=20.5,
            rh_pct=50.0,
            co2_ppm=360.0,
            lung_temp_c=20.0,
            lung_rh_pct=50.0,
            outdoor_temp_c=18.0,
            outdoor_rh_pct=50.0,
            config=cfg,
        )
    )
    assert dark_low.lung_room_demand is not None
    assert dark_low.lung_room_demand.request_co2_ventilation is False

    # 3) High occupied-room CO2 (1350 ppm > 1200 ppm) boosts even during lights-off, capped in quiet
    high_co2 = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 23, 0, tzinfo=UTC),
            targets=flower,
            temp_c=20.5,
            rh_pct=50.0,
            co2_ppm=1350.0,
            lung_temp_c=20.0,
            lung_rh_pct=50.0,
            outdoor_temp_c=18.0,
            outdoor_rh_pct=50.0,
            config=ControllerConfig(
                min_room_ventilation_pct=15.0,
                max_room_ventilation_pct=75.0,
                lung_room_quiet_hours_enabled=True,
                lung_room_quiet_hours_start=time(22, 0),
                lung_room_quiet_hours_end=time(7, 0),
                lung_room_quiet_max_ventilation_pct=30.0,
            ),
        )
    )
    assert high_co2.lung_room_demand is not None
    assert high_co2.lung_room_demand.request_co2_ventilation is True
    arb_quiet = arbitrate_lung_room((high_co2.lung_room_demand,), kwl_targets)
    assert arb_quiet.commands[0].level_pct == pytest.approx(30.0)
    assert arb_quiet.commands[0].reason_key == "arbiter_quiet_hours_cap"


def test_kwl_free_heat_and_hum_assist_reconciliation_and_co2_no_false_credit() -> None:
    """Verify KWL heat/hum boosts reconcile assist status while CO2-only boosts never fake climate credit."""
    t0 = datetime(2026, 6, 15, 11, 59, tzinfo=UTC)
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)  # day 22-26 °C, RH 55-70
    kwl_only = SharedLungRoomTargets(ventilation_id="fan.kwl")
    cfg = ControllerConfig(min_room_ventilation_pct=15.0, max_room_ventilation_pct=75.0)
    prev_counters = PersistentCounters(last_tick_utc=t0)

    # 1) Cold tent (19 °C), room 19 °C, warm outdoor 26 °C -> KWL free heating assist
    heat_snap = make_tick(
        now,
        targets=veg,
        temp_c=19.0,
        rh_pct=58.0,
        lung_temp_c=19.0,
        lung_rh_pct=55.0,
        outdoor_temp_c=26.0,
        outdoor_rh_pct=45.0,
        counters=prev_counters,
        config=cfg,
    )
    heat_res = evaluate_tick(heat_snap)
    assert heat_res.status is ControllerStatus.OUT_OF_RANGE
    assert heat_res.reason_key == "out_of_range_too_cold"
    assert heat_res.lung_room_demand is not None
    assert heat_res.lung_room_demand.ventilation_boost_axis == "heat"
    assert heat_res.counters.unmet_demand.unmet_heating_hours > 0.0
    arb_heat = arbitrate_lung_room((heat_res.lung_room_demand,), kwl_only)
    rec_heat = reconcile_lung_room_assist(
        heat_res,
        snapshot=heat_snap,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_heat),
    )
    assert rec_heat.status is ControllerStatus.HEATING
    assert rec_heat.reason_key == "lung_room_heating_assist"
    assert rec_heat.counters.unmet_demand.unmet_heating_hours == 0.0

    # 2) Dry tent (25.5 °C, 35% RH), room 24 °C / 35%, humid outdoor 22 °C / 70% -> KWL humidify assist
    hum_snap = make_tick(
        now,
        targets=veg,
        temp_c=25.5,
        rh_pct=35.0,
        lung_temp_c=24.0,
        lung_rh_pct=35.0,
        outdoor_temp_c=22.0,
        outdoor_rh_pct=70.0,
        counters=prev_counters,
        config=cfg,
    )
    hum_res = evaluate_tick(hum_snap)
    assert hum_res.status is ControllerStatus.OUT_OF_RANGE
    assert hum_res.reason_key == "out_of_range_too_dry"
    assert hum_res.lung_room_demand is not None
    assert hum_res.lung_room_demand.ventilation_boost_axis == "humidify"
    assert hum_res.counters.unmet_demand.unmet_humidify_hours > 0.0
    arb_hum = arbitrate_lung_room((hum_res.lung_room_demand,), kwl_only)
    rec_hum = reconcile_lung_room_assist(
        hum_res,
        snapshot=hum_snap,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_hum),
    )
    assert rec_hum.status is ControllerStatus.HUMIDIFYING
    assert rec_hum.reason_key == "lung_room_humidifying_assist"
    assert rec_hum.counters.unmet_demand.unmet_humidify_hours == 0.0

    # 3) Hot tent (28 °C) requesting cooling on hot outdoor day (32 °C > room 27 °C, KWL cannot cool)
    #    with low CO2 (350 ppm): KWL boosts strictly for CO2 -> labeled arbiter_co2_fresh_air_boost
    #    and never falsely credits cool_assisted (even if quiet-hours cap changes reason_key).
    hot_co2_cfg = ControllerConfig(
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=75.0,
        lung_room_quiet_hours_enabled=True,
        lung_room_quiet_hours_start=time(11, 0),
        lung_room_quiet_hours_end=time(14, 0),
        lung_room_quiet_max_ventilation_pct=30.0,
    )
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C, RH 45-55
    co2_hot_snap = make_tick(
        now,
        targets=flower,
        temp_c=26.5,
        rh_pct=52.0,
        co2_ppm=350.0,
        lung_temp_c=26.0,
        lung_rh_pct=50.0,
        outdoor_temp_c=32.0,
        outdoor_rh_pct=45.0,
        counters=prev_counters,
        config=cfg,
    )
    co2_hot_res = evaluate_tick(co2_hot_snap)
    assert co2_hot_res.lung_room_demand is not None
    assert co2_hot_res.lung_room_demand.request_cool is True
    assert co2_hot_res.lung_room_demand.ventilation_boost_axis == "co2"
    arb_co2 = arbitrate_lung_room((co2_hot_res.lung_room_demand,), kwl_only)
    assert arb_co2.commands[0].reason_key == "arbiter_co2_fresh_air_boost"

    # Under quiet-hours cap, arbiter emits arbiter_quiet_hours_cap; reconcile must still NOT fake cool assist.
    co2_hot_quiet_snap = replace(co2_hot_snap, config=hot_co2_cfg)
    co2_hot_quiet_res = evaluate_tick(co2_hot_quiet_snap)
    assert co2_hot_quiet_res.lung_room_demand is not None
    arb_co2_quiet = arbitrate_lung_room((co2_hot_quiet_res.lung_room_demand,), kwl_only)
    assert arb_co2_quiet.commands[0].reason_key == "arbiter_quiet_hours_cap"
    rec_co2_quiet = reconcile_lung_room_assist(
        co2_hot_quiet_res,
        snapshot=co2_hot_quiet_snap,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_co2_quiet),
    )
    assert rec_co2_quiet.status is ControllerStatus.OUT_OF_RANGE
    assert rec_co2_quiet.reason_key == "out_of_range_too_warm"
    assert rec_co2_quiet.counters.unmet_demand.unmet_cooling_hours > 0.0


def test_axis_priority_isolation_prevents_cycle_guard_quiet_and_multi_tent_bleeding() -> None:
    """P1 priority on one Lung-Room axis must never bleed onto unrelated P3 axes."""
    now = datetime(2026, 6, 15, 23, 0, tzinfo=UTC)
    recent = now - timedelta(seconds=60)
    sep_targets = SharedLungRoomTargets(
        ventilation_id="fan.kwl",
        dehumidifier_id="switch.room_dehum",
        humidifier_id="switch.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_heat",
    )
    shared_climate_targets = SharedLungRoomTargets(
        dehumidifier_id="switch.room_dehum",
        cooler_id="climate.room_heatpump",
        heater_id="climate.room_heatpump",
    )

    # 1) Late-flower tent with P1 dehumidification + normal P3 cooling (not high_temp_override):
    #    room dehumidifier bypasses min-off (P1), while room AC stays P3 and honors min-off.
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    tick_res = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=late_flower,
            temp_c=26.2,
            rh_pct=56.0,
            co2_ppm=340.0,
            lung_temp_c=25.5,
            lung_rh_pct=55.0,
            outdoor_temp_c=31.0,
            outdoor_rh_pct=72.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 60.0),),
            config=ControllerConfig(
                min_room_ventilation_pct=15.0,
                max_room_ventilation_pct=75.0,
                lung_room_quiet_hours_enabled=True,
                lung_room_quiet_hours_start=time(11, 0),
                lung_room_quiet_hours_end=time(14, 0),
                lung_room_quiet_max_ventilation_pct=25.0,
            ),
        ),
        growbox_id="tent_late",
    )
    dem = tick_res.lung_room_demand
    assert dem is not None
    assert dem.request_dehumidify is True
    assert dem.request_cool is True
    assert dem.ventilation_boost_axis == "co2"
    assert dem.moisture_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert dem.thermal_priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dem.ventilation_priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dem.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # Separate cooler + shared heat-pump both honor min_off_cycle_guard; CO2 KWL honors quiet cap.
    arb_sep = arbitrate_lung_room(
        (dem,),
        sep_targets,
        actuator_states={
            "switch.room_dehum": ActuatorStateSnapshot(
                "switch.room_dehum", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=recent
            ),
            "climate.room_ac": ActuatorStateSnapshot(
                "climate.room_ac", ActuatorRole.COOLER, False, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    cmds_sep = {c.actuator_id: c for c in arb_sep.commands}
    assert cmds_sep["switch.room_dehum"].turn_on is True
    assert cmds_sep["switch.room_dehum"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert cmds_sep["climate.room_ac"].turn_on is False
    assert cmds_sep["climate.room_ac"].priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert cmds_sep["climate.room_ac"].reason_key == "min_off_cycle_guard"
    assert cmds_sep["fan.kwl"].level_pct == pytest.approx(25.0)
    assert cmds_sep["fan.kwl"].reason_key == "arbiter_quiet_hours_cap"

    arb_shared = arbitrate_lung_room(
        (dem,),
        shared_climate_targets,
        actuator_states={
            "climate.room_heatpump": ActuatorStateSnapshot(
                "climate.room_heatpump", ActuatorRole.COOLER, False, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    cmds_shared = {c.actuator_id: c for c in arb_shared.commands}
    assert cmds_shared["climate.room_heatpump"].turn_on is False
    assert cmds_shared["climate.room_heatpump"].reason_key == "min_off_cycle_guard"

    # 2) Quiet-hours appliance pause: P1 dehum runs, P3 room heat is paused;
    #    P1 high-temp cool runs, P3 room humidify is paused.
    arb_q_heat = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_dry",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.DRYING,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_dehumidify=True,
                request_heat=True,
                quiet_hours_active=True,
                quiet_pause_appliances=True,
            ),
        ),
        sep_targets,
    )
    q_heat_cmds = {c.actuator_id: c for c in arb_q_heat.commands}
    assert q_heat_cmds["switch.room_dehum"].turn_on is True
    assert q_heat_cmds["climate.room_heat"].turn_on is False
    assert q_heat_cmds["climate.room_heat"].reason_key == "arbiter_quiet_hours_paused"

    arb_q_hum = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_veg_hot",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                moisture_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_cool=True,
                request_humidify=True,
                quiet_hours_active=True,
                quiet_pause_appliances=True,
            ),
        ),
        sep_targets,
    )
    q_hum_cmds = {c.actuator_id: c for c in arb_q_hum.commands}
    assert q_hum_cmds["climate.room_ac"].turn_on is True
    assert q_hum_cmds["switch.room_hum"].turn_on is False
    assert q_hum_cmds["switch.room_hum"].reason_key == "arbiter_quiet_hours_paused"

    # 3) Multi-tent isolation: Tent A's P1 thermal cooling must NOT elevate its P3 humidification
    #    over Tent B's P3 flowering dehumidification, nor P1 dehum elevate P3 heat over larger cool.
    arb_multi_m = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_veg_hot",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                moisture_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_cool=True,
                request_humidify=True,
            ),
            LungRoomDemand(
                growbox_id="tent_flower",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                moisture_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_dehumidify=True,
            ),
        ),
        sep_targets,
    )
    multi_m_cmds = {c.actuator_id: c for c in arb_multi_m.commands}
    assert multi_m_cmds["switch.room_dehum"].turn_on is True
    assert multi_m_cmds["switch.room_hum"].turn_on is False
    assert multi_m_cmds["climate.room_ac"].turn_on is True

    arb_multi_t = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_late",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_dehumidify=True,
                request_heat=True,
                thermal_error_c=0.2,
                target_room_temp_c=23.0,
            ),
            LungRoomDemand(
                growbox_id="tent_veg_warm",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                thermal_error_c=2.5,
                target_room_temp_c=19.0,
            ),
        ),
        sep_targets,
    )
    multi_t_cmds = {c.actuator_id: c for c in arb_multi_t.commands}
    assert multi_t_cmds["climate.room_ac"].turn_on is True
    assert multi_t_cmds["climate.room_heat"].turn_on is False
    assert multi_t_cmds["switch.room_dehum"].turn_on is True


def test_reconcile_uses_transition_temp_band_after_lights_off() -> None:
    """Lights-just-turned-off warm tent inside the 45-min transition ramp does not accrue cooling saturation."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25, night 20-21
    # 18:05 is 5 min into dark period: interpolated band ~23.56-24.56 °C (not raw night 20-21 °C!)
    now = datetime(2026, 6, 15, 18, 5, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=5)
    snap = make_tick(
        now,
        targets=flower,
        temp_c=24.4,
        rh_pct=48.0,
        lung_temp_c=22.0,
        lung_rh_pct=46.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            saturation_active_seconds=(("room_assist:cooler", 1500.0),),
        ),
        local_dt=now,
    )
    raw = evaluate_tick(snap, growbox_id="tent_a")
    assert raw.is_lights_on is False
    # Simulate an active room cooler assist (e.g., driven by a sibling tent)
    ac_targets = SharedLungRoomTargets(cooler_id="climate.room_ac")
    arb_ac = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_a",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "climate.room_ac",
                ActuatorRole.COOLER,
                True,
                level_pct=19.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_cool",
            ),
        ),
        status=LungRoomStatus.COOLING,
    )
    # Attach a cooling demand to prove temp_err against the interpolated band (0.0 °C) prevents saturation
    forced_raw = replace(
        raw,
        lung_room_demand=replace(raw.lung_room_demand, request_cool=True)
        if raw.lung_room_demand is not None
        else None,
    )
    reconciled = reconcile_lung_room_assist(
        forced_raw,
        snapshot=snap,
        assist=LungRoomAssistContext(targets=ac_targets, arbitration=arb_ac),
    )
    assert dict(reconciled.capacity_states).get("lung_room:cooler") is None
    assert dict(reconciled.counters.role_load)["lung_room:cooler"].saturated_hours == 0.0
    assert (
        dict(reconciled.counters.saturation_active_seconds).get("room_assist:cooler", 0.0) < 1500.0
    )


def test_arbiter_axis_accurate_winner_thermal_override_and_idle_box() -> None:
    """Arbiter reports the actual active axis winner and never misreports an idle box or thermal loser."""
    targets = SharedLungRoomTargets(
        dehumidifier_id="switch.room_dehum",
        humidifier_id="switch.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_heat",
    )

    # 1) Thermal-error tiebreak: Box A (LATE_FLOWER, minor heat err=0.4) vs Box B (SEEDLING, large cool err=3.0)
    #    Box B wins COOLING -> winning_growbox_id == "box_b", thermal_winner_id == "box_b".
    box_a_heat = LungRoomDemand(
        growbox_id="box_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_heat=True,
        thermal_error_c=0.4,
        target_room_temp_c=23.0,
    )
    box_b_cool = LungRoomDemand(
        growbox_id="box_b",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.SEEDLING,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        thermal_error_c=3.0,
        target_room_temp_c=19.0,
    )
    arb_cool = arbitrate_lung_room((box_a_heat, box_b_cool), targets)
    assert arb_cool.status is LungRoomStatus.COOLING
    assert arb_cool.winning_growbox_id == "box_b"
    assert arb_cool.thermal_winner_id == "box_b"

    # Reconcile Box A (too cold, no tent heater): must recognize sibling preemption by Box B!
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    # LATE_FLOWER day 22-24 °C
    snap_a = make_tick(
        now,
        phase=GrowthPhase.LATE_FLOWER,
        temp_c=21.6,
        rh_pct=45.0,
        lung_temp_c=20.0,
        lung_rh_pct=45.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
    )
    raw_a = evaluate_tick(snap_a, growbox_id="box_a")
    assert raw_a.status is ControllerStatus.OUT_OF_RANGE
    assert raw_a.reason_key == "out_of_range_too_cold"
    rec_a = reconcile_lung_room_assist(
        raw_a,
        snapshot=snap_a,
        assist=LungRoomAssistContext(targets=targets, arbitration=arb_cool),
    )
    assert rec_a.reason_key == "out_of_range_lung_room_sibling_priority"
    assert rec_a.climate_conflict == "shared_lung_room_priority"

    # Even if Box A ALSO wins DEHUMIDIFYING (making headline status DEHUMIDIFYING & winner box_a),
    # thermal_winner_id is still box_b so Box A's cold shortfall still detects sibling preemption!
    box_a_dehum_heat = LungRoomDemand(
        growbox_id="box_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
        request_heat=True,
        thermal_error_c=0.4,
        target_room_temp_c=23.0,
    )
    arb_split = arbitrate_lung_room((box_a_dehum_heat, box_b_cool), targets)
    assert arb_split.status is LungRoomStatus.DEHUMIDIFYING
    assert arb_split.winning_growbox_id == "box_a"
    assert arb_split.moisture_winner_id == "box_a"
    assert arb_split.thermal_winner_id == "box_b"
    rec_a_split = reconcile_lung_room_assist(
        raw_a,
        snapshot=snap_a,
        assist=LungRoomAssistContext(targets=targets, arbitration=arb_split),
    )
    assert rec_a_split.reason_key == "out_of_range_lung_room_sibling_priority"

    # 2) Idle higher-sensitivity box (DRYING) must NEVER be reported as winner while Box B drives room
    idle_drying = LungRoomDemand(
        growbox_id="box_drying_idle",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.DRYING,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    active_veg = LungRoomDemand(
        growbox_id="box_veg_active",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        target_room_rh_pct=58.0,
    )
    arb_idle_vs_active = arbitrate_lung_room((idle_drying, active_veg), targets)
    assert arb_idle_vs_active.status is LungRoomStatus.HUMIDIFYING
    assert arb_idle_vs_active.winning_growbox_id == "box_veg_active"
    assert arb_idle_vs_active.moisture_winner_id == "box_veg_active"


def test_unified_deduplicate_commands_and_kwl_throttle_during_hum_min_off_guard() -> None:
    """deduplicate_commands enforces unified ranking; KWL stays throttled across humidifier min-off pause."""
    # 1) Unified deduplicate_commands SSOT edge cases
    p0_off = ActuatorCommand(
        "switch.shared",
        ActuatorRole.IRRIGATION_VALVE,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    p1_idle_off = ActuatorCommand(
        "switch.shared",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="idle",
    )
    p3_on = ActuatorCommand(
        "switch.shared",
        ActuatorRole.COOLER,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="arbiter_room_cool",
    )
    p2_off = ActuatorCommand(
        "switch.shared",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="paused_tending",
    )
    p3_off = ActuatorCommand(
        "switch.shared",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    # P0 safety cutoff beats P3 ON
    assert deduplicate_commands((p3_on, p0_off))[0] == p0_off
    # P1 idle OFF yields to active P3 ON
    assert deduplicate_commands((p1_idle_off, p3_on))[0] == p3_on
    # P2 OFF beats P3 OFF when both are OFF
    assert deduplicate_commands((p3_off, p2_off))[0] == p2_off
    # existing dict merging works
    merged = deduplicate_commands((p0_off,), existing={"switch.shared": p3_on})
    assert merged == (p0_off,)

    # 2) KWL humidification throttling persists during brief humidifier min_off_cycle_guard pause,
    #    while quiet-hours pause does NOT throttle KWL.
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    targets = SharedLungRoomTargets(
        humidifier_id="humidifier.room_hum",
        ventilation_id="fan.kwl",
    )
    hum_demand = LungRoomDemand(
        growbox_id="tent_veg",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        throttle_ventilation=True,
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=75.0,
        target_room_rh_pct=58.0,
    )
    hum_states = {
        "humidifier.room_hum": ActuatorStateSnapshot(
            "humidifier.room_hum",
            ActuatorRole.HUMIDIFIER,
            is_on=False,
            last_changed_at=now - timedelta(seconds=60),  # < 180s min_off_cycle_guard
        )
    }
    arb_min_off = arbitrate_lung_room(
        (hum_demand,),
        targets,
        actuator_states=hum_states,
        now_utc=now,
    )
    cmds_min_off = {c.actuator_id: c for c in arb_min_off.commands}
    assert cmds_min_off["humidifier.room_hum"].turn_on is False
    assert cmds_min_off["humidifier.room_hum"].reason_key == "min_off_cycle_guard"
    assert arb_min_off.transient_ventilation_throttled is True
    assert cmds_min_off["fan.kwl"].reason_key == "arbiter_throttle_for_humidification"
    assert arb_min_off.status is LungRoomStatus.VENTILATION_THROTTLED

    # Quiet-paused humidifier (genuinely off) must NOT throttle KWL
    quiet_hum_demand = LungRoomDemand(
        growbox_id="tent_veg",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        throttle_ventilation=True,
        quiet_hours_active=True,
        quiet_pause_appliances=True,
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=75.0,
        target_room_rh_pct=58.0,
    )
    arb_quiet = arbitrate_lung_room((quiet_hum_demand,), targets)
    assert arb_quiet.transient_ventilation_throttled is False


def test_arbiter_tiebreaks_and_reconcile_edge_cases() -> None:
    """Cover opposing-axis tiebreaks, legacy vent boost without axis, and missing room sensors."""
    targets = SharedLungRoomTargets(
        ventilation_id="fan.kwl",
        dehumidifier_id="switch.room_dehum",
        humidifier_id="switch.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_heat",
    )

    # 1) Secondary (humidifier) outranks primary (dehumidifier) on higher moisture_priority
    dehum_p3 = LungRoomDemand(
        growbox_id="box_dehum",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.SEEDLING,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        moisture_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
    )
    hum_p1 = LungRoomDemand(
        growbox_id="box_hum",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_humidify=True,
    )
    arb_hum = arbitrate_lung_room((dehum_p3, hum_p1), targets)
    assert arb_hum.status is LungRoomStatus.HUMIDIFYING
    assert arb_hum.moisture_winner_id == "box_hum"

    # 2) Same thermal tier + error diff < 0.5C -> more sensitive phase (DRYING heat vs SEEDLING cool) wins
    cool_seedling = LungRoomDemand(
        growbox_id="box_seed",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.SEEDLING,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        thermal_error_c=1.0,
        target_room_temp_c=20.0,
    )
    heat_drying = LungRoomDemand(
        growbox_id="box_dry",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.DRYING,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_heat=True,
        thermal_error_c=1.1,
        target_room_temp_c=22.0,
    )
    arb_heat = arbitrate_lung_room((cool_seedling, heat_drying), targets)
    assert arb_heat.status is LungRoomStatus.HEATING
    assert arb_heat.thermal_winner_id == "box_dry"

    # 3) Legacy demand with ventilation_boost_axis=None + mismatched is_lights_on fallback + no room temp
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    snap = make_tick(
        now,
        temp_c=29.0,
        rh_pct=50.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, None, None),
        counters=PersistentCounters(last_tick_utc=now - timedelta(seconds=300)),
        config=ControllerConfig(lights_on_time=time(6, 0)),
        local_dt=now,
    )
    raw = evaluate_tick(snap)
    # Force is_lights_on mismatch to cover resolve_result_temp_band fallback branch
    mismatched_res = replace(raw, is_lights_on=not raw.is_lights_on)
    assert resolve_result_temp_band(snap, mismatched_res) == snap.targets.night_temp_c

    legacy_demand = _make_demand(
        growbox_id="tent_1",
        phase=GrowthPhase.EARLY_FLOWER,
        request_cool=True,
        desired_ventilation_pct=80.0,
        ventilation_boost_axis=None,
    )
    arb_vent = _make_arb_result(
        commands=(
            ActuatorCommand(
                actuator_id="fan.kwl",
                role=ActuatorRole.ROOM_VENTILATION,
                turn_on=True,
                level_pct=80.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_ventilation_boost",
            ),
        ),
        status=LungRoomStatus.VENTILATION_BOOST,
    )
    rec_vent = reconcile_lung_room_assist(
        replace(raw, lung_room_demand=legacy_demand),
        snapshot=snap,
        assist=LungRoomAssistContext(targets=targets, arbitration=arb_vent),
    )
    assert rec_vent.status is ControllerStatus.COOLING_ACTIVE

    # Window-open paused arbitration with missing room sensors keeps original out-of-range reason
    arb_win = _make_arb_result(
        window_open_paused=True,
        status=LungRoomStatus.PAUSED_WINDOW_OPEN,
    )
    rec_win = reconcile_lung_room_assist(
        replace(
            raw,
            status=ControllerStatus.OUT_OF_RANGE,
            reason_key="out_of_range_too_warm",
            lung_room_metrics=None,
        ),
        snapshot=snap,
        assist=LungRoomAssistContext(targets=targets, arbitration=arb_win),
    )
    assert rec_win.reason_key == "out_of_range_too_warm"


def test_lung_demand_sanitizes_non_finite_and_invalid_inputs() -> None:
    """Non-finite telemetry/config values, zero/negative CO2, and open windows fail safely."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Missing lung_room clamps corrupt persisted gain; standby_lung_demand sanitizes NaN RH
    no_room_snap = make_tick(
        now,
        targets=flower,
        temp_c=25.0,
        rh_pct=50.0,
        counters=PersistentCounters(
            climate_loop=ClimateLoopState(room_to_tent_gain=math.nan),
        ),
    )
    no_room_out = build_lung_room_demand(no_room_snap, _make_signals(), [])
    assert no_room_out.demand is None
    assert no_room_out.room_to_tent_gain == pytest.approx(DEFAULT_ROOM_TO_TENT_GAIN)

    stby_nan = standby_lung_demand("box_a", GrowthPhase.EARLY_FLOWER, math.nan)
    assert stby_nan.max_room_rh_pct == pytest.approx(DEFAULT_LUNG_ROOM_MAX_RH_PCT)

    # 2) Non-finite offset, dt, baselines, errors, outdoor temp, and config bounds never explode
    corrupt_cfg = ControllerConfig(
        lung_room_max_rh_pct=math.nan,
        lung_room_min_temp_c=math.nan,
        lung_room_max_temp_c=math.nan,
        min_room_ventilation_pct=math.nan,
        max_room_ventilation_pct=math.inf,
        lung_room_quiet_max_ventilation_pct=math.nan,
        thermal_dim_start_c=math.nan,
    )
    corrupt_snap = make_tick(
        now,
        targets=flower,
        temp_c=27.0,
        rh_pct=50.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, math.inf, 50.0),
        counters=PersistentCounters(
            climate_loop=ClimateLoopState(
                lung_cool_assist_latched=True,
                lung_cool_setpoint_offset_c=math.nan,
                room_to_tent_gain=math.nan,
                lung_cool_baseline_room_temp_c=math.nan,
                lung_cool_baseline_tent_temp_c=math.inf,
            ),
        ),
        config=corrupt_cfg,
    )
    events: list[SafetyEvent] = []
    out = build_lung_room_demand(
        corrupt_snap,
        _make_signals(
            need_cooling=True,
            need_humidifying=True,
            cooling_saturated=True,
            cooling_vs_humidity_share=math.nan,
            temp_err=math.nan,
            dt_seconds=math.inf,
            has_tent_humidifier=True,
            vpd_err=math.inf,
            rh_deficit=math.inf,
            co2_ppm=0.0,
        ),
        events,
    )
    assert out.demand is not None
    assert out.cool_setpoint_offset_c == 0.0
    assert out.room_to_tent_gain == pytest.approx(DEFAULT_ROOM_TO_TENT_GAIN)
    assert out.cool_no_benefit is False
    assert out.cool_baseline_room_temp_c == pytest.approx(22.0)
    assert out.cool_baseline_tent_temp_c == pytest.approx(27.0)
    assert out.demand.thermal_error_c == 0.0
    assert out.demand.cooling_vs_humidity_share is None
    assert out.demand.close_shading is False
    assert out.demand.request_humidify is False
    assert out.demand.request_co2_ventilation is False
    assert out.demand.max_room_rh_pct == pytest.approx(DEFAULT_LUNG_ROOM_MAX_RH_PCT)
    assert out.demand.min_room_ventilation_pct == 0.0
    assert out.demand.max_room_ventilation_pct == 75.0

    # 3) Non-finite room sensors fail safe like None; negative CO2 ignored; window_open clears shading
    nan_room_snap = make_tick(
        now,
        targets=flower,
        temp_c=27.0,
        rh_pct=65.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, math.nan, math.nan),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 28.0, 45.0),
        config=ControllerConfig(lung_room_min_temp_c=24.0, lung_room_max_temp_c=20.0),
    )
    out_nan_room = build_lung_room_demand(
        nan_room_snap,
        _make_signals(
            need_cooling=True,
            need_drying=True,
            dehum_heat_blocked=True,
            dry_cooling_constrained=True,
            co2_ppm=-15.0,
        ),
        [],
    )
    assert out_nan_room.demand is not None
    assert out_nan_room.demand.request_dehumidify is True
    assert out_nan_room.demand.request_cool is True
    assert out_nan_room.demand.close_shading is True
    assert out_nan_room.demand.request_co2_ventilation is False
    assert out_nan_room.demand.min_room_temp_c == pytest.approx(24.0)
    assert out_nan_room.demand.max_room_temp_c == pytest.approx(24.0)

    out_win_open = build_lung_room_demand(
        nan_room_snap,
        _make_signals(window_open=True, need_cooling=True, cooling_saturated=True),
        [],
    )
    assert out_win_open.demand is not None
    assert out_win_open.demand.request_cool is False
    assert out_win_open.demand.close_shading is False


def test_lung_demand_outdoor_moisture_and_thermal_safety_guards() -> None:
    """KWL never pulls wetter air into mold/near-ceiling rooms or hot air above max_room_temp."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    cfg = ControllerConfig(
        lung_room_max_rh_pct=62.0,
        lung_room_max_temp_c=26.0,
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=75.0,
    )

    # 1) Mold-breaching room (24 °C / 66% RH -> ~14.4 g/m3) with cool wetter outdoor
    #    (20 °C / 95% RH -> ~16.4 g/m3): KWL cooling must stay blocked!
    mold_wet_snap = make_tick(
        now,
        targets=flower,
        temp_c=27.5,
        rh_pct=55.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 66.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 20.0, 95.0),
        config=cfg,
    )
    mold_wet_out = build_lung_room_demand(
        mold_wet_snap,
        _make_signals(need_cooling=True, cooling_saturated=True, temp_err=2.5),
        [],
    )
    assert mold_wet_out.demand is not None
    assert mold_wet_out.demand.room_mold_breach is True
    assert mold_wet_out.demand.desired_ventilation_pct is None
    assert mold_wet_out.demand.ventilation_boost_axis is None

    # 2) Near-ceiling room (26 °C / 59% RH -> ~14.3 g/m3) with cool wetter outdoor
    #    (22 °C / 90% RH -> ~17.5 g/m3): P3 cool blocked, P1 high_temp_override still cools
    near_ceil_snap = make_tick(
        now,
        targets=flower,
        temp_c=27.5,
        rh_pct=55.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 26.0, 59.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 22.0, 90.0),
        config=cfg,
    )
    p3_near = build_lung_room_demand(
        near_ceil_snap,
        _make_signals(need_cooling=True, cooling_saturated=True, temp_err=2.5),
        [],
    )
    assert p3_near.demand is not None
    assert p3_near.demand.desired_ventilation_pct is None

    p1_near = build_lung_room_demand(
        near_ceil_snap,
        _make_signals(
            need_cooling=True,
            cooling_saturated=True,
            high_temp_override=True,
            temp_err=6.5,
        ),
        [],
    )
    assert p1_near.demand is not None
    assert p1_near.demand.desired_ventilation_pct == pytest.approx(75.0)
    assert p1_near.demand.ventilation_boost_axis == "cool"

    # 3) Room already above max_room_temp (26.5 >= 26.0 °C): hot humid outdoor (32 °C / 65% RH)
    #    must NOT trigger KWL humidification boost
    hot_hum_snap = make_tick(
        now,
        targets=resolve_effective_targets(GrowthPhase.EARLY_VEG),
        temp_c=25.0,
        rh_pct=35.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 26.5, 35.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 32.0, 65.0),
        config=cfg,
    )
    hot_hum_out = build_lung_room_demand(
        hot_hum_snap,
        _make_signals(need_humidifying=True),
        [],
    )
    assert hot_hum_out.demand is not None
    assert hot_hum_out.demand.request_humidify is True
    assert hot_hum_out.demand.desired_ventilation_pct is None


def test_lung_demand_dehum_target_leaf_vpd_clamp_and_baseline_sync() -> None:
    """Verify combined mold+tent dehum target, IR leaf delta clamping, and synchronized baselines."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)

    # 1) Combined room_mold_breach + tent drying keeps stricter AH-projected tent target (< 57%),
    #    while wall-only room_mold_breach targets max_room_rh_pct - 5% (57.0%).
    breach_snap = make_tick(
        now,
        targets=late_flower,
        temp_c=23.0,
        rh_pct=55.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.0, 65.0),
        config=ControllerConfig(lung_room_max_rh_pct=62.0),
    )
    wall_only = build_lung_room_demand(breach_snap, _make_signals(), [])
    assert wall_only.demand is not None
    assert wall_only.demand.target_room_dehum_rh_pct == pytest.approx(57.0)

    combined = build_lung_room_demand(
        breach_snap,
        _make_signals(need_drying=True, drying_saturated=True),
        [],
    )
    assert combined.demand is not None
    assert combined.demand.target_room_dehum_rh_pct is not None
    assert combined.demand.target_room_dehum_rh_pct < 57.0

    # 2) VPD-only manual targets with explicit leaf_temperature_c clamp extreme IR offsets to +/-5C
    vpd_targets = resolve_manual_targets(
        late_flower,
        target_mode=ManualTargetMode.VPD_ONLY,
        target_temp_c=25.0,
        target_rh_pct=50.0,
        target_vpd_kpa=1.2,
    )
    clamped_snap = make_tick(
        now,
        targets=vpd_targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 62.0, leaf_temperature_c=30.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 58.0),
    )
    extreme_snap = make_tick(
        now,
        targets=vpd_targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 62.0, leaf_temperature_c=55.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 58.0),
    )
    vpd_signals = _make_signals(need_drying=True, drying_saturated=True)
    out_clamped = build_lung_room_demand(clamped_snap, vpd_signals, [])
    out_extreme = build_lung_room_demand(extreme_snap, vpd_signals, [])
    assert out_clamped.demand is not None
    assert out_extreme.demand is not None
    assert (
        out_extreme.demand.target_room_dehum_rh_pct == out_clamped.demand.target_room_dehum_rh_pct
    )

    # 3) Missing tent temp during latched cooling keeps both cooling baselines synchronized as None
    #    and high_temp_override=True with need_cooling=False preserves active pre-cool offset.
    missing_tent_snap = make_tick(
        now,
        targets=late_flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 55.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0),
        counters=PersistentCounters(
            climate_loop=ClimateLoopState(
                lung_cool_assist_latched=True,
                lung_cool_setpoint_offset_c=1.5,
                lung_cool_no_benefit=True,
            ),
        ),
    )
    out_missing_tent = build_lung_room_demand(
        missing_tent_snap,
        _make_signals(high_temp_override=True, dt_seconds=600.0),
        [],
    )
    assert out_missing_tent.cool_assist_latched is True
    assert out_missing_tent.cool_baseline_room_temp_c is None
    assert out_missing_tent.cool_baseline_tent_temp_c is None
    assert out_missing_tent.cool_setpoint_offset_c == pytest.approx(1.5)
    assert out_missing_tent.cool_no_benefit is True


def test_arbiter_sanitizes_non_finite_inputs_and_preserves_determinism() -> None:
    """Non-finite demands, bounds, setpoints, and odor offsets fail safely and deterministically."""
    targets = SharedLungRoomTargets(
        ventilation_id="fan.kwl",
        dehumidifier_id="switch.room_dehum",
        humidifier_id="switch.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_heat",
        has_separate_extract_fan=True,
        odor_negative_pressure_enabled=True,
        odor_negative_pressure_offset_pct=math.nan,
    )

    # 1) NaN/inf max_room_rh_pct, setpoints, thermal errors, vent bounds, and pre-cool metadata
    #    produce identical finite outputs regardless of input ordering.
    corrupt = LungRoomDemand(
        growbox_id="box_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
        request_cool=True,
        max_room_rh_pct=math.nan,
        min_room_temp_c=math.nan,
        max_room_temp_c=math.inf,
        min_room_ventilation_pct=math.nan,
        max_room_ventilation_pct=math.inf,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=math.nan,
        desired_ventilation_pct=math.inf,
        target_room_temp_c=math.nan,
        target_room_dehum_rh_pct=math.nan,
        pre_cooling_offset_c=math.inf,
        base_cool_room_temp_c=math.nan,
        thermal_error_c=math.nan,
    )
    clean = LungRoomDemand(
        growbox_id="box_b",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
        request_cool=True,
        max_room_rh_pct=58.0,
        min_room_temp_c=18.0,
        max_room_temp_c=24.0,
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=70.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=30.0,
        desired_ventilation_pct=150.0,
        target_room_temp_c=19.5,
        target_room_dehum_rh_pct=46.0,
        pre_cooling_offset_c=1.5,
        base_cool_room_temp_c=21.0,
        thermal_error_c=1.2,
    )
    arb_fwd = arbitrate_lung_room((corrupt, clean), targets)
    arb_rev = arbitrate_lung_room((clean, corrupt), targets)
    assert arb_fwd == arb_rev
    assert arb_fwd.effective_max_room_rh_pct == pytest.approx(58.0)
    assert arb_fwd.thermal_winner_id == "box_b"
    assert arb_fwd.pre_cooling_active is True
    assert arb_fwd.pre_cooling_offset_c == pytest.approx(1.5)
    assert arb_fwd.pre_cooling_base_temp_c == pytest.approx(21.0)
    by_id = {c.actuator_id: c for c in arb_fwd.commands}
    assert by_id["switch.room_dehum"].level_pct == pytest.approx(46.0)
    assert by_id["climate.room_ac"].level_pct == pytest.approx(19.5)
    # Non-finite quiet cap falls back to default 25% (stricter than 30%), and non-finite odor
    # offset falls back to default 10% capped cleanly at that 25% quiet ceiling.
    assert by_id["fan.kwl"].secondary_level_pct == pytest.approx(
        DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT
    )
    assert by_id["fan.kwl"].level_pct == pytest.approx(
        DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT - DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    )

    # All-standby with non-finite max_room_rh_pct falls back safely to default RH ceiling.
    arb_stby = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="box_s",
                operating_mode=OperatingMode.STANDBY,
                phase=GrowthPhase.CURING,
                priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                max_room_rh_pct=math.nan,
            ),
        ),
        targets,
    )
    assert arb_stby.all_standby is True
    assert arb_stby.effective_max_room_rh_pct == pytest.approx(DEFAULT_LUNG_ROOM_MAX_RH_PCT)

    # 2) Disjoint multi-tent room temp limits ([22, 26] vs [16, 20]) keep the safer side for
    #    both cooling (clamped >= 22) and heating (clamped <= 20).
    disjoint_cool = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=18.0,
                min_room_temp_c=22.0,
                max_room_temp_c=26.0,
            ),
            LungRoomDemand(
                growbox_id="t2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                min_room_temp_c=16.0,
                max_room_temp_c=20.0,
            ),
        ),
        SharedLungRoomTargets(cooler_id="climate.room_ac"),
    )
    assert disjoint_cool.commands[0].level_pct == pytest.approx(22.0)

    disjoint_heat = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_heat=True,
                target_room_temp_c=24.0,
                min_room_temp_c=22.0,
                max_room_temp_c=26.0,
            ),
            LungRoomDemand(
                growbox_id="t2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                min_room_temp_c=16.0,
                max_room_temp_c=20.0,
            ),
        ),
        SharedLungRoomTargets(heater_id="climate.room_heat"),
    )
    assert disjoint_heat.commands[0].level_pct == pytest.approx(20.0)

    # 3) Multi-tent humidification picks the mold-conservative finite target regardless of order,
    #    and ignores non-finite cooling_vs_humidity_share while clamping share > 1.0 safely.
    hum_a = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        throttle_ventilation=True,
        target_room_rh_pct=58.0,
        cooling_vs_humidity_share=math.inf,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=80.0,
    )
    hum_b = LungRoomDemand(
        growbox_id="tent_b",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        throttle_ventilation=True,
        target_room_rh_pct=52.0,
        cooling_vs_humidity_share=1.5,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=80.0,
    )
    hum_targets = SharedLungRoomTargets(humidifier_id="hum.room", ventilation_id="fan.kwl")
    arb_hum_ab = arbitrate_lung_room((hum_a, hum_b), hum_targets)
    arb_hum_ba = arbitrate_lung_room((hum_b, hum_a), hum_targets)
    assert arb_hum_ab == arb_hum_ba
    hum_by_id = {c.actuator_id: c for c in arb_hum_ab.commands}
    assert hum_by_id["hum.room"].level_pct == pytest.approx(52.0)
    # inf share on tent_a was ignored; share=1.5 on tent_b clamped to 1.0 -> mid_vent_cap 56%.
    assert hum_by_id["fan.kwl"].level_pct == pytest.approx(56.0)
    assert arb_hum_ab.ventilation_winner_id == "tent_b"

    # Extreme low max_room_rh_pct never produces a negative humidifier setpoint.
    arb_zero_rh = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_z",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                max_room_rh_pct=0.0,
                target_room_rh_pct=math.nan,
            ),
        ),
        SharedLungRoomTargets(humidifier_id="hum.room"),
    )
    assert arb_zero_rh.commands[0].level_pct == pytest.approx(0.0)


def test_arbiter_mold_breach_combo_dedup_tiebreaks_and_timed_exclusions() -> None:
    """Verify P1 mold breach invariants, combo dedup accuracy, thermal tiebreak, & timed holds."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    old = now - timedelta(minutes=10)
    recent = now - timedelta(seconds=60)

    # 1) Same thermal tier + error diff < 0.5C where cooling phase outranks heating -> cooling wins.
    cool_flower = LungRoomDemand(
        growbox_id="box_fl",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        thermal_error_c=1.0,
        target_room_temp_c=19.5,
    )
    heat_veg = LungRoomDemand(
        growbox_id="box_veg",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        thermal_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_heat=True,
        thermal_error_c=1.2,
        target_room_temp_c=23.0,
    )
    arb_cool_tie = arbitrate_lung_room(
        (cool_flower, heat_veg),
        SharedLungRoomTargets(cooler_id="climate.ac", heater_id="climate.heat"),
    )
    assert arb_cool_tie.status is LungRoomStatus.COOLING
    assert arb_cool_tie.thermal_winner_id == "box_fl"

    # 2) room_mold_breach=True with default P3 axis priorities still enforces P1 across moisture &
    #    ventilation, and blocks humidification even if request_dehumidify was omitted.
    mold_only = LungRoomDemand(
        growbox_id="box_mold",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        room_mold_breach=True,
        desired_ventilation_pct=100.0,
        max_room_ventilation_pct=60.0,
    )
    hum_sibling = LungRoomDemand(
        growbox_id="box_dry",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        throttle_ventilation=True,
        target_room_rh_pct=55.0,
    )
    arb_mold_block = arbitrate_lung_room(
        (mold_only, hum_sibling),
        SharedLungRoomTargets(
            ventilation_id="fan.kwl",
            humidifier_id="hum.room",
            dehumidifier_id="dehum.room",
        ),
        actuator_states={
            "hum.room": ActuatorStateSnapshot(
                "hum.room", ActuatorRole.HUMIDIFIER, True, 55.0, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    mold_by_id = {c.actuator_id: c for c in arb_mold_block.commands}
    assert arb_mold_block.status is LungRoomStatus.MOLD_GUARD
    assert mold_by_id["hum.room"].turn_on is False
    assert mold_by_id["hum.room"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert mold_by_id["hum.room"].reason_key == REASON_MUTUAL_EXCLUSION_GUARD
    assert mold_by_id["fan.kwl"].turn_on is True
    assert mold_by_id["fan.kwl"].level_pct == pytest.approx(100.0)
    assert mold_by_id["fan.kwl"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # room_mold_breach + request_dehumidify with default moisture_priority still bypasses min-off.
    mold_dehum = replace(mold_only, request_dehumidify=True)
    arb_mold_dehum = arbitrate_lung_room(
        (mold_dehum,),
        SharedLungRoomTargets(dehumidifier_id="dehum.room"),
        actuator_states={
            "dehum.room": ActuatorStateSnapshot(
                "dehum.room", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    assert arb_mold_dehum.commands[0].turn_on is True
    assert arb_mold_dehum.commands[0].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Shared combo entity (dehumidifier_id == cooler_id == heater_id): status, winners, and
    #    pre_cooling_active reflect the actual deduplicated winning command.
    combo_targets = SharedLungRoomTargets(
        dehumidifier_id="climate.combo",
        cooler_id="climate.combo",
        heater_id="climate.combo",
    )
    p1_cool = LungRoomDemand(
        growbox_id="tent_cool",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_cool=True,
        target_room_temp_c=19.0,
    )
    p3_dehum = LungRoomDemand(
        growbox_id="tent_dehum",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        moisture_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
    )
    arb_combo_cool = arbitrate_lung_room((p1_cool, p3_dehum), combo_targets)
    assert len(arb_combo_cool.commands) == 1
    assert arb_combo_cool.commands[0].role is ActuatorRole.COOLER
    assert arb_combo_cool.status is LungRoomStatus.COOLING
    assert arb_combo_cool.winning_growbox_id == "tent_cool"
    assert arb_combo_cool.thermal_winner_id == "tent_cool"
    assert arb_combo_cool.moisture_winner_id is None

    p1_dehum = replace(
        p3_dehum,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    p3_precool = LungRoomDemand(
        growbox_id="tent_cool",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        target_room_temp_c=19.0,
        pre_cooling_offset_c=2.0,
        base_cool_room_temp_c=21.0,
    )
    arb_combo_dehum = arbitrate_lung_room((p1_dehum, p3_precool), combo_targets)
    assert len(arb_combo_dehum.commands) == 1
    assert arb_combo_dehum.commands[0].role is ActuatorRole.DEHUMIDIFIER
    assert arb_combo_dehum.status is LungRoomStatus.DEHUMIDIFYING
    assert arb_combo_dehum.thermal_winner_id is None
    assert arb_combo_dehum.pre_cooling_active is False
    assert arb_combo_dehum.pre_cooling_target_temp_c is None

    # 4) Quiet-paused cooling coasting on min_on_cycle_guard does not report pre_cooling_active.
    quiet_precool = replace(p3_precool, quiet_hours_active=True, quiet_pause_appliances=True)
    arb_coast = arbitrate_lung_room(
        (quiet_precool,),
        SharedLungRoomTargets(cooler_id="climate.room_ac"),
        actuator_states={
            "climate.room_ac": ActuatorStateSnapshot(
                "climate.room_ac", ActuatorRole.COOLER, True, 20.0, last_changed_at=recent
            ),
        },
        now_utc=now,
    )
    assert arb_coast.commands[0].turn_on is True
    assert arb_coast.commands[0].reason_key == REASON_MIN_ON_CYCLE_GUARD
    assert arb_coast.pre_cooling_active is False

    # 5) Cold-outdoor conflict during quiet hours with quiet ceiling > mid_vent_cap keeps odor
    #    negative pressure extract capped at mid_vent_cap (56%, not quiet ceiling 70%).
    cold_quiet = LungRoomDemand(
        growbox_id="tent_cold",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
        desired_ventilation_pct=80.0,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=80.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=70.0,
        heat_vs_dehum_cold_outdoor=True,
    )
    arb_cold_odor = arbitrate_lung_room(
        (cold_quiet,),
        SharedLungRoomTargets(
            ventilation_id="fan.kwl",
            has_separate_extract_fan=True,
            odor_negative_pressure_enabled=True,
            odor_negative_pressure_offset_pct=10.0,
        ),
    )
    assert arb_cold_odor.commands[0].secondary_level_pct == pytest.approx(56.0)
    assert arb_cold_odor.commands[0].level_pct == pytest.approx(46.0)

    # 6) Equal-speed multi-tent KWL boosts deterministically report lung_room_cap in either order.
    co2_50 = LungRoomDemand(
        growbox_id="box_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_co2_ventilation=True,
        ventilation_boost_axis="co2",
        desired_ventilation_pct=50.0,
        max_room_ventilation_pct=50.0,
    )
    cool_50 = LungRoomDemand(
        growbox_id="box_b",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        ventilation_boost_axis="cool",
        desired_ventilation_pct=50.0,
        max_room_ventilation_pct=50.0,
    )
    kwl_only = SharedLungRoomTargets(ventilation_id="fan.kwl")
    arb_tie_ab = arbitrate_lung_room((co2_50, cool_50), kwl_only)
    arb_tie_ba = arbitrate_lung_room((cool_50, co2_50), kwl_only)
    assert arb_tie_ab.commands[0].limit is not None
    assert arb_tie_ab.commands[0].limit == arb_tie_ba.commands[0].limit
    assert arb_tie_ab.commands[0].limit.kind == "lung_room_cap"
    assert arb_tie_ab.commands[0].limit.unconstrained_pct == pytest.approx(100.0)

    # 7) Timed excluded_until blocks opposing P3 moisture start while active and unblocks on expiry.
    moisture_targets = SharedLungRoomTargets(
        dehumidifier_id="dehum.room",
        humidifier_id="hum.room",
    )
    p3_dehum_req = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
    )
    active_excl_states = {
        "dehum.room": ActuatorStateSnapshot(
            "dehum.room", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=old
        ),
        "hum.room": ActuatorStateSnapshot(
            "hum.room",
            ActuatorRole.HUMIDIFIER,
            True,
            55.0,
            excluded=True,
            excluded_until=now + timedelta(minutes=10),
            last_changed_at=old,
        ),
    }
    arb_excl_active = arbitrate_lung_room(
        (p3_dehum_req,), moisture_targets, actuator_states=active_excl_states, now_utc=now
    )
    excl_cmds = {c.actuator_id: c for c in arb_excl_active.commands}
    assert excl_cmds["dehum.room"].turn_on is False
    assert excl_cmds["dehum.room"].reason_key == REASON_MUTUAL_EXCLUSION_GUARD
    assert arb_excl_active.status is LungRoomStatus.IDLE

    expired_excl_states = {
        **active_excl_states,
        "hum.room": replace(
            active_excl_states["hum.room"], excluded_until=now - timedelta(seconds=1)
        ),
    }
    arb_excl_expired = arbitrate_lung_room(
        (p3_dehum_req,), moisture_targets, actuator_states=expired_excl_states, now_utc=now
    )
    expired_cmds = {c.actuator_id: c for c in arb_excl_expired.commands}
    assert expired_cmds["dehum.room"].turn_on is True
    assert arb_excl_expired.status is LungRoomStatus.DEHUMIDIFYING


def test_reconcile_balanced_kwl_zero_min_vent_opposing_appliance_and_hints() -> None:
    """Balanced KWL cools even at 0% min_vent, suppresses hints, and yields to opposing appliances."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(minutes=10)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    kwl_targets = SharedLungRoomTargets(ventilation_id="fan.kwl", humidifier_id="hum.room")

    # 1) Warm & dry tent with min_room_ventilation_pct=0.0%: balanced KWL runs at >0% even though
    #    demand.desired_ventilation_pct == 0.0, rolls back unmet cooling, and suppresses window hint.
    snap_zero_min = make_tick(
        now,
        targets=veg,
        temp_c=29.2,
        rh_pct=46.0,
        lung_temp_c=24.5,
        lung_rh_pct=34.0,
        outdoor_temp_c=17.0,
        outdoor_rh_pct=35.0,
        actuators=(),
        counters=PersistentCounters(
            last_tick_utc=prev,
            unmet_demand=UnmetDemandCounters(observed_hours=2.0, unmet_cooling_hours=0.5),
        ),
        config=ControllerConfig(min_room_ventilation_pct=0.0, max_room_ventilation_pct=80.0),
    )
    raw_zero_min = evaluate_tick(snap_zero_min, growbox_id="tent_veg")
    assert raw_zero_min.lung_room_demand is not None
    assert raw_zero_min.lung_room_demand.throttle_ventilation is True
    assert raw_zero_min.lung_room_demand.desired_ventilation_pct == pytest.approx(0.0)
    assert raw_zero_min.lung_room_demand.ventilation_boost_axis is None
    assert raw_zero_min.status is ControllerStatus.OUT_OF_RANGE
    assert raw_zero_min.reason_key == "out_of_range_too_warm"
    assert any(h.code == "open_window_cool" for h in raw_zero_min.action_hints)

    arb_bal = arbitrate_lung_room((raw_zero_min.lung_room_demand,), kwl_targets)
    bal_cmd = next(c for c in arb_bal.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert bal_cmd.reason_key == "arbiter_balanced_cool_humidify"
    assert bal_cmd.turn_on is True

    rec_bal = reconcile_lung_room_assist(
        raw_zero_min,
        snapshot=snap_zero_min,
        assist=LungRoomAssistContext(targets=kwl_targets, arbitration=arb_bal),
    )
    assert rec_bal.status is ControllerStatus.COOLING_ACTIVE
    assert rec_bal.reason_key == "lung_room_cooling_assist"
    assert rec_bal.counters.unmet_demand.unmet_cooling_hours == pytest.approx(0.5)
    assert all(h.code != "open_window_cool" for h in rec_bal.action_hints)

    # 2) Non-throttled sibling under arbiter_balanced_cool_humidify: cool axis is assisted,
    #    unrelated dehumidify axis is not, and non-finite/None desired_ventilation_pct is ignored.
    rec_bal_cool_sib = reconcile_lung_room_assist(
        replace(
            raw_zero_min,
            lung_room_demand=LungRoomDemand(
                growbox_id="tent_cool_sib",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                desired_ventilation_pct=75.0,
                ventilation_boost_axis="cool",
            ),
        ),
        snapshot=snap_zero_min,
        assist=LungRoomAssistContext(targets=kwl_targets, arbitration=arb_bal),
    )
    assert rec_bal_cool_sib.status is ControllerStatus.COOLING_ACTIVE
    assert rec_bal_cool_sib.reason_key == "lung_room_cooling_assist"

    rec_bal_nan_sib = reconcile_lung_room_assist(
        replace(
            raw_zero_min,
            lung_room_demand=LungRoomDemand(
                growbox_id="tent_nan_sib",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                desired_ventilation_pct=float("nan"),
                ventilation_boost_axis="cool",
            ),
        ),
        snapshot=snap_zero_min,
        assist=LungRoomAssistContext(targets=kwl_targets, arbitration=arb_bal),
    )
    assert rec_bal_nan_sib.status is ControllerStatus.OUT_OF_RANGE

    # 3) Active opposing room HEATER blocks KWL cool credit when another tent drives KWL boost
    snap_hot = make_tick(
        now,
        targets=flower,
        temp_c=26.5,
        rh_pct=51.0,
        lung_temp_c=26.0,
        lung_rh_pct=50.0,
        outdoor_temp_c=16.0,
        outdoor_rh_pct=45.0,
        actuators=(),
        counters=PersistentCounters(
            last_tick_utc=prev,
            unmet_demand=UnmetDemandCounters(observed_hours=2.0, unmet_cooling_hours=1.0),
        ),
    )
    raw_hot = evaluate_tick(snap_hot, growbox_id="tent_hot")
    assert raw_hot.status is ControllerStatus.OUT_OF_RANGE
    assert raw_hot.reason_key == "out_of_range_too_warm"
    assert raw_hot.lung_room_demand is not None
    assert raw_hot.lung_room_demand.ventilation_boost_axis == "cool"
    arb_heat_plus_kwl = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_cold",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=65.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "climate.room_heat",
                ActuatorRole.HEATER,
                True,
                level_pct=24.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_heat",
            ),
            ActuatorCommand(
                "fan.kwl",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=50.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_ventilation_boost",
            ),
        ),
        status=LungRoomStatus.HEATING,
        thermal_winner_id="tent_cold",
        ventilation_winner_id="tent_wet",
    )
    rec_opposed = reconcile_lung_room_assist(
        raw_hot,
        snapshot=snap_hot,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(heater_id="climate.room_heat", ventilation_id="fan.kwl"),
            arbitration=arb_heat_plus_kwl,
        ),
    )
    assert rec_opposed.status is ControllerStatus.OUT_OF_RANGE
    assert rec_opposed.reason_key == "out_of_range_lung_room_sibling_priority"
    assert rec_opposed.climate_conflict == "shared_lung_room_priority"
    assert rec_opposed.counters.unmet_demand.unmet_cooling_hours > 1.0

    # 4) Pure P3 KWL dehumidify boost (without room_mold_breach) suppresses open_window_dry hint
    snap_p3_dehum = make_tick(
        now,
        targets=flower,
        temp_c=24.5,
        rh_pct=57.0,
        lung_temp_c=24.5,
        lung_rh_pct=56.0,
        outdoor_temp_c=14.0,
        outdoor_rh_pct=45.0,
        actuators=(),
        counters=PersistentCounters(last_tick_utc=prev),
        config=ControllerConfig(lung_room_max_rh_pct=65.0, max_room_ventilation_pct=100.0),
    )
    raw_p3_dehum = evaluate_tick(snap_p3_dehum, growbox_id="tent_fl")
    assert raw_p3_dehum.lung_room_demand is not None
    assert raw_p3_dehum.lung_room_demand.room_mold_breach is False
    assert raw_p3_dehum.lung_room_demand.ventilation_boost_axis == "dehumidify"
    assert any(h.code == "open_window_dry" for h in raw_p3_dehum.action_hints)
    kwl_only = SharedLungRoomTargets(ventilation_id="fan.kwl")
    arb_p3_dehum = arbitrate_lung_room((raw_p3_dehum.lung_room_demand,), kwl_only)
    rec_p3_dehum = reconcile_lung_room_assist(
        raw_p3_dehum,
        snapshot=snap_p3_dehum,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_p3_dehum),
    )
    assert rec_p3_dehum.status is ControllerStatus.DEHUMIDIFYING
    assert rec_p3_dehum.reason_key == "lung_room_dehumidifying_assist"
    assert all(h.code != "open_window_dry" for h in rec_p3_dehum.action_hints)


def test_reconcile_kwl_only_blocked_reasons_quiet_zero_and_limit_attribution() -> None:
    """KWL-only setups explain paused/unavailable/quiet-0% and isolate CO2/floor limits."""
    now = datetime(2026, 7, 15, 23, 0, tzinfo=UTC)
    prev = now - timedelta(minutes=10)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    kwl_only = SharedLungRoomTargets(ventilation_id="fan.kwl")

    snap_hot = make_tick(
        now,
        local_time=time(23, 0),
        targets=flower,
        temp_c=29.0,
        rh_pct=50.0,
        lung_temp_c=28.0,
        lung_rh_pct=48.0,
        outdoor_temp_c=16.0,
        outdoor_rh_pct=45.0,
        actuators=(),
        counters=PersistentCounters(last_tick_utc=prev),
        config=ControllerConfig(
            min_room_ventilation_pct=0.0,
            max_room_ventilation_pct=75.0,
            lung_room_quiet_hours_enabled=True,
            lung_room_quiet_hours_start=time(22, 0),
            lung_room_quiet_hours_end=time(7, 0),
            lung_room_quiet_max_ventilation_pct=0.0,
        ),
    )
    raw_hot = evaluate_tick(snap_hot, growbox_id="tent_hot")
    assert raw_hot.status is ControllerStatus.OUT_OF_RANGE
    assert raw_hot.reason_key == "out_of_range_too_warm"
    assert raw_hot.lung_room_demand is not None

    # 1) Quiet hours caps KWL to 0% (turn_on=False) -> quiet_hours reason + capped hours accrue
    arb_quiet_zero = arbitrate_lung_room((raw_hot.lung_room_demand,), kwl_only)
    assert arb_quiet_zero.commands[0].turn_on is False
    assert arb_quiet_zero.commands[0].reason_key == "arbiter_quiet_hours_cap"
    rec_quiet_zero = reconcile_lung_room_assist(
        raw_hot,
        snapshot=snap_hot,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_quiet_zero),
    )
    assert rec_quiet_zero.status is ControllerStatus.OUT_OF_RANGE
    assert rec_quiet_zero.reason_key == "out_of_range_lung_room_quiet_hours"
    assert rec_quiet_zero.counters.unmet_demand.user_capped_lung_ventilation_hours > 0.0

    # 2) KWL-only paused / unavailable on active boost -> honest paused/unavailable reason
    arb_boost = arbitrate_lung_room(
        (replace(raw_hot.lung_room_demand, quiet_hours_active=False),),
        kwl_only,
    )
    rec_paused = reconcile_lung_room_assist(
        raw_hot,
        snapshot=snap_hot,
        assist=LungRoomAssistContext(
            targets=kwl_only,
            arbitration=arb_boost,
            paused_actuator_ids=frozenset({"fan.kwl"}),
        ),
    )
    assert rec_paused.reason_key == "out_of_range_lung_room_actuator_paused"

    rec_unavail = reconcile_lung_room_assist(
        raw_hot,
        snapshot=snap_hot,
        assist=LungRoomAssistContext(
            targets=kwl_only,
            arbitration=arb_boost,
            unavailable_actuator_ids=frozenset({"fan.kwl"}),
        ),
    )
    assert rec_unavail.reason_key == "out_of_range_lung_room_actuator_unavailable"

    # 3) max_room_ventilation_pct=0% (not quiet hours) keeps original reason while accruing cap hours
    arb_zero_cap = arbitrate_lung_room(
        (
            replace(
                raw_hot.lung_room_demand,
                quiet_hours_active=False,
                max_room_ventilation_pct=0.0,
            ),
        ),
        kwl_only,
    )
    assert arb_zero_cap.commands[0].turn_on is False
    assert arb_zero_cap.commands[0].reason_key == "arbiter_room_ventilation_boost"
    rec_zero_cap = reconcile_lung_room_assist(
        raw_hot,
        snapshot=snap_hot,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_zero_cap),
    )
    assert rec_zero_cap.reason_key == "out_of_range_too_warm"
    assert rec_zero_cap.counters.unmet_demand.user_capped_lung_ventilation_hours > 0.0

    # 4) CO2-only quiet cap on hot tent (outdoor 32 C) never accrues user_capped_lung_ventilation_hours
    snap_co2 = make_tick(
        now,
        local_time=time(23, 0),
        targets=flower,
        temp_c=27.0,
        rh_pct=50.0,
        co2_ppm=1350.0,
        lung_temp_c=26.5,
        lung_rh_pct=48.0,
        outdoor_temp_c=32.0,
        outdoor_rh_pct=45.0,
        actuators=(),
        counters=PersistentCounters(last_tick_utc=prev),
        config=ControllerConfig(
            min_room_ventilation_pct=15.0,
            max_room_ventilation_pct=75.0,
            lung_room_quiet_hours_enabled=True,
            lung_room_quiet_hours_start=time(22, 0),
            lung_room_quiet_hours_end=time(7, 0),
            lung_room_quiet_max_ventilation_pct=30.0,
        ),
    )
    raw_co2 = evaluate_tick(snap_co2, growbox_id="tent_co2")
    assert raw_co2.lung_room_demand is not None
    assert raw_co2.lung_room_demand.ventilation_boost_axis == "co2"
    arb_co2 = arbitrate_lung_room((raw_co2.lung_room_demand,), kwl_only)
    rec_co2 = reconcile_lung_room_assist(
        raw_co2,
        snapshot=snap_co2,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_co2),
    )
    assert rec_co2.counters.unmet_demand.user_capped_lung_ventilation_hours == 0.0
    assert "room_ventilation" not in dict(rec_co2.capacity_states)

    # 5) Humidification floor limit (applied > unconstrained) credits humidifying tent only, not cooler tent
    thr_demand = LungRoomDemand(
        growbox_id="tent_dry",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        throttle_ventilation=True,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=75.0,
    )
    arb_thr = arbitrate_lung_room(
        (thr_demand,),
        SharedLungRoomTargets(ventilation_id="fan.kwl", humidifier_id="hum.room"),
    )
    rec_thr_hum = reconcile_lung_room_assist(
        replace(raw_hot, lung_room_demand=thr_demand),
        snapshot=snap_hot,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_thr),
    )
    assert rec_thr_hum.counters.unmet_demand.user_capped_lung_ventilation_hours > 0.0

    rec_thr_cool = reconcile_lung_room_assist(
        raw_hot,
        snapshot=snap_hot,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_thr),
    )
    assert rec_thr_cool.counters.unmet_demand.user_capped_lung_ventilation_hours == 0.0

    # 6) demand=None, non-finite LimitInfo, equal applied==unconstrained, and idempotent summary merge
    arb_bad_lim = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_hot",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=65.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "fan.kwl",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=50.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_ventilation_boost",
                limit=LimitInfo("lung_room_cap", float("nan"), 50.0),
            ),
            ActuatorCommand(
                "fan.kwl2",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=50.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_ventilation_boost",
                limit=LimitInfo("lung_room_cap", 50.0, 50.0),
            ),
        ),
        status=LungRoomStatus.VENTILATION_BOOST,
    )
    rec_no_demand = reconcile_lung_room_assist(
        replace(raw_hot, lung_room_demand=None),
        snapshot=snap_hot,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_quiet_zero),
    )
    assert rec_no_demand.counters.unmet_demand.user_capped_lung_ventilation_hours == 0.0
    rec_bad_lim = reconcile_lung_room_assist(
        replace(
            raw_hot,
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.ROOM_VENTILATION,
                    actuator_id="fan.old",
                    kind="quiet_hours",
                    unconstrained_pct=75.0,
                    applied_pct=25.0,
                    relevant=True,
                ),
            ),
        ),
        snapshot=snap_hot,
        assist=LungRoomAssistContext(targets=kwl_only, arbitration=arb_bad_lim),
    )
    assert rec_bad_lim.counters.unmet_demand.user_capped_lung_ventilation_hours == 0.0
    assert all(s.actuator_id != "fan.old" for s in rec_bad_lim.limited_actuators)


def test_reconcile_degraded_sensors_non_finite_counters_and_room_rh_fallback() -> None:
    """Degraded ticks preserve room_assist timers; non-finite counters/configs fail closed."""
    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(minutes=5)
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)

    # 1) Degraded growbox sensors (growbox_metrics is None) preserve room_assist:* saturation
    #    timers, keep sensor_degraded reason, and still surface relevant room_ventilation cap.
    snap_deg = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, None),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 68.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
        actuators=(),
        counters=PersistentCounters(
            last_tick_utc=prev,
            saturation_active_seconds=(("room_assist:dehumidifier", 1200.0),),
        ),
    )
    raw_deg = evaluate_tick(snap_deg, growbox_id="tent_deg")
    assert raw_deg.growbox_metrics is None
    assert raw_deg.status is ControllerStatus.OUT_OF_RANGE
    assert raw_deg.reason_key == "sensor_degraded"
    arb_p1_cap = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_deg",
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "fan.kwl",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=75.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="arbiter_room_ventilation_boost",
                limit=LimitInfo(
                    kind="lung_room_cap",
                    unconstrained_pct=100.0,
                    applied_pct=75.0,
                    safety_purge_capped=True,
                ),
            ),
        ),
        status=LungRoomStatus.MOLD_GUARD,
    )
    rec_deg = reconcile_lung_room_assist(
        raw_deg,
        snapshot=snap_deg,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(ventilation_id="fan.kwl"),
            arbitration=arb_p1_cap,
        ),
    )
    assert rec_deg.reason_key == "sensor_degraded"
    assert dict(rec_deg.counters.saturation_active_seconds) == {"room_assist:dehumidifier": 1200.0}
    assert dict(rec_deg.capacity_states)["room_ventilation"] == "user_limited"

    # 2) Missing room temp probe with live room RH >= ceiling still reports humidity_limit
    snap_rh_only = make_tick(
        now,
        targets=seedling,
        temp_c=24.5,
        rh_pct=45.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, None, 65.0),
        actuators=(),
        config=ControllerConfig(lung_room_max_rh_pct=62.0),
    )
    raw_rh_only = evaluate_tick(snap_rh_only, growbox_id="tent_dry")
    assert raw_rh_only.lung_room_metrics is None
    assert raw_rh_only.reason_key == "out_of_range_too_dry"
    arb_idle = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_dry",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.IDLE,
    )
    rec_rh_only = reconcile_lung_room_assist(
        raw_rh_only,
        snapshot=snap_rh_only,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(humidifier_id="switch.room_hum"),
            arbitration=arb_idle,
        ),
    )
    assert rec_rh_only.reason_key == "out_of_range_lung_room_humidity_limit"

    # 3) Non-finite room telemetry or config bounds fail closed (no false temp/RH limit)
    snap_bad_cfg = replace(
        snap_rh_only,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, float("inf"), float("inf")),
        config=ControllerConfig(
            lung_room_min_temp_c=float("inf"),
            lung_room_max_temp_c=float("-inf"),
            lung_room_max_rh_pct=float("-inf"),
        ),
    )
    rec_bad_cfg = reconcile_lung_room_assist(
        raw_rh_only,
        snapshot=snap_bad_cfg,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(humidifier_id="switch.room_hum"),
            arbitration=arb_idle,
        ),
    )
    assert rec_bad_cfg.reason_key == "out_of_range_too_dry"

    # 4) Corrupt persisted unmet_demand (negative/NaN/-inf) sanitizes on rollback & cap overflow
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    snap_corrupt = make_tick(
        now,
        targets=veg,
        temp_c=18.0,
        rh_pct=58.0,
        lung_temp_c=18.0,
        lung_rh_pct=55.0,
        outdoor_temp_c=26.0,
        outdoor_rh_pct=45.0,
        actuators=(),
        counters=PersistentCounters(
            last_tick_utc=prev,
            unmet_demand=UnmetDemandCounters(
                observed_hours=-5.0,
                unmet_heating_hours=float("nan"),
                user_capped_lung_ventilation_hours=sys.float_info.max,
            ),
        ),
        config=ControllerConfig(max_room_ventilation_pct=50.0),
    )
    raw_corrupt = evaluate_tick(snap_corrupt, growbox_id="tent_cold")
    assert raw_corrupt.lung_room_demand is not None
    # Force huge cur_unmet.user_capped_lung_ventilation_hours to exercise overflow guard
    raw_overflow = replace(
        raw_corrupt,
        counters=replace(
            raw_corrupt.counters,
            unmet_demand=replace(
                raw_corrupt.counters.unmet_demand,
                user_capped_lung_ventilation_hours=sys.float_info.max,
            ),
        ),
    )
    arb_heat_kwl = arbitrate_lung_room(
        (raw_corrupt.lung_room_demand,),
        SharedLungRoomTargets(ventilation_id="fan.kwl"),
    )
    rec_corrupt = reconcile_lung_room_assist(
        raw_overflow,
        snapshot=snap_corrupt,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(ventilation_id="fan.kwl"),
            arbitration=arb_heat_kwl,
        ),
    )
    assert rec_corrupt.status is ControllerStatus.HEATING
    assert rec_corrupt.counters.unmet_demand.unmet_heating_hours == 0.0
    assert (
        rec_corrupt.counters.unmet_demand.user_capped_lung_ventilation_hours == sys.float_info.max
    )
    # dt_obs must be ~5 min (0.0833 h), NOT 5.0833 h from negative observed_hours!
    vent_rl = dict(rec_corrupt.counters.role_load)["room_ventilation"]
    assert vent_rl.demand_hours == pytest.approx(5.0 / 60.0, abs=1e-3)


@pytest.mark.parametrize(
    ("phase", "expect_odor"),
    [
        (GrowthPhase.EARLY_FLOWER, True),
        (GrowthPhase.LATE_FLOWER, True),
        (GrowthPhase.DRYING, True),
        (GrowthPhase.SEEDLING, False),
        (GrowthPhase.EARLY_VEG, False),
        (GrowthPhase.LATE_VEG, False),
        (GrowthPhase.STRETCH, False),
        (GrowthPhase.CURING, False),
    ],
)
def test_arbiter_idle_odor_negative_pressure_phases_and_zero_quiet_ceiling(
    phase: GrowthPhase,
    expect_odor: bool,
) -> None:
    """Idle odor negative pressure runs only in odor phases and drops cleanly at 0% quiet ceiling."""
    odor_targets = SharedLungRoomTargets(
        ventilation_id="fan.kwl",
        has_separate_extract_fan=True,
        odor_negative_pressure_enabled=True,
        odor_negative_pressure_offset_pct=10.0,
    )
    idle_zero_min = _make_demand(
        growbox_id="tent_odor",
        phase=phase,
        min_room_ventilation_pct=0.0,
        max_room_ventilation_pct=75.0,
    )
    arb = arbitrate_lung_room((idle_zero_min,), odor_targets)
    assert arb.status is LungRoomStatus.IDLE
    assert arb.ventilation_winner_id is None
    if expect_odor:
        assert len(arb.commands) == 1
        cmd = arb.commands[0]
        assert cmd.turn_on is True
        assert cmd.reason_key == "arbiter_odor_negative_pressure"
        assert cmd.priority is PriorityTier.P4_COMFORT_AND_EFFICIENCY
        assert cmd.level_pct == pytest.approx(0.0)
        assert cmd.secondary_level_pct == pytest.approx(10.0)

        # Quiet ceiling below min_vent + offset pulls supply down so extract stays within ceiling.
        arb_capped = arbitrate_lung_room(
            (
                replace(
                    idle_zero_min,
                    min_room_ventilation_pct=20.0,
                    quiet_hours_active=True,
                    quiet_max_room_ventilation_pct=25.0,
                ),
            ),
            odor_targets,
        )
        assert arb_capped.commands[0].secondary_level_pct == pytest.approx(25.0)
        assert arb_capped.commands[0].level_pct == pytest.approx(15.0)

        # Quiet ceiling of 0% collapses supply == extract == 0% -> omit odor command cleanly.
        arb_zero = arbitrate_lung_room(
            (
                replace(
                    idle_zero_min,
                    quiet_hours_active=True,
                    quiet_max_room_ventilation_pct=0.0,
                ),
            ),
            odor_targets,
        )
        assert arb_zero.commands == ()
    else:
        assert arb.commands == ()


@pytest.mark.parametrize(
    "recovery_type",
    [VentilationRecoveryType.HEAT_RECOVERY, VentilationRecoveryType.ENTHALPY],
)
def test_lung_demand_recovery_frost_shutoff_and_unheated_chill_margin(
    recovery_type: VentilationRecoveryType,
) -> None:
    """WRG/ERV enforces deep-frost shutoff, unheated chill margin, P1 mold bypass, and summer bypass."""
    now = datetime(2026, 1, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    dry_signals = _make_signals(need_drying=True, drying_saturated=True)
    base_cfg = ControllerConfig(
        lung_room_min_temp_c=20.0,
        lung_room_max_rh_pct=62.0,
        max_room_ventilation_pct=75.0,
        lung_room_ventilation_recovery_type=recovery_type,
        lung_room_ventilation_summer_bypass=False,
        lung_room_has_heater=False,
    )

    # 1) Deep frost (<= -3 °C) blocks P3 KWL drying even above room_min_t, yet P1 mold bypasses it.
    frost_snap = make_tick(
        now,
        targets=flower,
        temp_c=24.0,
        rh_pct=58.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.5, 55.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, RECOVERY_FROST_SHUTOFF_TEMP_C, 50.0),
        config=base_cfg,
    )
    frost_p3 = build_lung_room_demand(frost_snap, dry_signals, [])
    assert frost_p3.demand is not None
    assert frost_p3.demand.desired_ventilation_pct is None
    assert frost_p3.demand.ventilation_boost_axis is None

    frost_mold_snap = replace(
        frost_snap,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.5, 68.0),
    )
    frost_p1 = build_lung_room_demand(frost_mold_snap, dry_signals, [])
    assert frost_p1.demand is not None
    assert frost_p1.demand.room_mold_breach is True
    assert frost_p1.demand.desired_ventilation_pct == pytest.approx(100.0)
    assert frost_p1.demand.ventilation_boost_axis == "mold"

    # 2) Above frost threshold (+2 °C) and above room_min_t (21.5 °C) -> P3 KWL drying allowed.
    mild_winter_snap = make_tick(
        now,
        targets=flower,
        temp_c=24.0,
        rh_pct=58.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.5, 55.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 2.0, 50.0),
        config=base_cfg,
    )
    mild_out = build_lung_room_demand(mild_winter_snap, dry_signals, [])
    assert mild_out.demand is not None
    assert mild_out.demand.desired_ventilation_pct == pytest.approx(75.0)
    assert mild_out.demand.ventilation_boost_axis == "dehumidify"

    # 3) Below room_min_t: allowed within margin or with room heater; blocked when unheated past margin.
    within_margin_snap = replace(
        mild_winter_snap,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 55.0),
    )
    within_out = build_lung_room_demand(within_margin_snap, dry_signals, [])
    assert within_out.demand is not None
    assert within_out.demand.desired_ventilation_pct == pytest.approx(75.0)

    chilled_temp = 20.0 - RECOVERY_UNHEATED_CHILL_MARGIN_C
    chilled_snap = replace(
        mild_winter_snap,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, chilled_temp, 55.0),
    )
    chilled_unheated = build_lung_room_demand(chilled_snap, dry_signals, [])
    assert chilled_unheated.demand is not None
    assert chilled_unheated.demand.desired_ventilation_pct is None

    chilled_heated = build_lung_room_demand(
        replace(chilled_snap, config=replace(base_cfg, lung_room_has_heater=True)),
        dry_signals,
        [],
    )
    assert chilled_heated.demand is not None
    assert chilled_heated.demand.desired_ventilation_pct == pytest.approx(75.0)

    # 4) Active summer bypass treats recovery unit as unrecovered and blocks at room <= min_temp.
    bypass_snap = make_tick(
        now,
        targets=flower,
        temp_c=24.0,
        rh_pct=58.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.0, 55.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 16.0, 45.0),
        config=replace(
            base_cfg,
            lung_room_min_temp_c=23.0,
            lung_room_ventilation_summer_bypass=True,
        ),
    )
    bypass_out = build_lung_room_demand(bypass_snap, dry_signals, [])
    assert bypass_out.demand is not None
    assert bypass_out.demand.desired_ventilation_pct is None


def test_lung_demand_manual_vpd_fallback_and_temp_only_rh_projection() -> None:
    """Manual VPD_ONLY leaf-offset fallbacks and TEMP_ONLY safe-RH margins project deterministically."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) VPD_ONLY without IR leaf sensor uses day (-1.5 °C) vs night (0.0 °C) leaf offsets,
    #    and control_temperature=False bases pre-cooling on thermal_dim_start_c - 4.0 °C.
    vpd_targets = resolve_manual_targets(
        flower,
        target_mode=ManualTargetMode.VPD_ONLY,
        target_temp_c=25.0,
        target_rh_pct=50.0,
        target_vpd_kpa=1.1,
    )
    vpd_snap = make_tick(
        now,
        targets=vpd_targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 62.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.0, 55.0),
        config=ControllerConfig(
            thermal_dim_start_c=28.0,
            lung_room_min_temp_c=16.0,
            lung_room_max_rh_pct=70.0,
        ),
    )
    day_out = build_lung_room_demand(
        vpd_snap,
        _make_signals(
            is_lights_on=True,
            need_drying=True,
            drying_saturated=True,
            need_cooling=True,
            cooling_saturated=True,
        ),
        [],
    )
    night_out = build_lung_room_demand(
        vpd_snap,
        _make_signals(is_lights_on=False, need_drying=True, drying_saturated=True),
        [],
    )
    assert day_out.demand is not None
    assert night_out.demand is not None
    assert day_out.demand.base_cool_room_temp_c == pytest.approx(24.0)
    assert day_out.demand.target_room_dehum_rh_pct is not None
    assert night_out.demand.target_room_dehum_rh_pct is not None
    # Cooler daytime leaf offset lowers target vapor pressure -> stricter (lower) room RH target.
    assert day_out.demand.target_room_dehum_rh_pct < night_out.demand.target_room_dehum_rh_pct

    # Missing tent temp in VPD_ONLY falls back to temp_band.midpoint cleanly.
    vpd_missing_tent = build_lung_room_demand(
        replace(vpd_snap, growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 62.0)),
        _make_signals(is_lights_on=True, need_drying=True, drying_saturated=True),
        [],
    )
    assert vpd_missing_tent.demand is not None
    assert vpd_missing_tent.demand.target_room_dehum_rh_pct is not None

    # 2) TEMP_ONLY derives dehum/hum margins from effective_max_rh_pct (-8% / -5%, floored >= 30%).
    temp_only_targets = resolve_manual_targets(
        flower,
        target_mode=ManualTargetMode.TEMP_ONLY,
        target_temp_c=24.0,
        target_rh_pct=50.0,
        target_vpd_kpa=1.1,
    )
    temp_only_snap = make_tick(
        now,
        targets=temp_only_targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 58.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, None, 50.0),
        config=ControllerConfig(lung_room_max_rh_pct=70.0),
    )
    temp_only_dehum = build_lung_room_demand(
        temp_only_snap,
        _make_signals(need_drying=True, drying_saturated=True),
        [],
    )
    temp_only_hum = build_lung_room_demand(
        temp_only_snap,
        _make_signals(need_humidifying=True),
        [],
    )
    assert temp_only_dehum.demand is not None
    assert temp_only_hum.demand is not None
    expected_dehum = max(30.0, temp_only_targets.effective_max_rh_pct - 8.0)
    expected_hum = max(30.0, temp_only_targets.effective_max_rh_pct - 5.0)
    assert temp_only_dehum.demand.target_room_dehum_rh_pct == pytest.approx(expected_dehum)
    assert temp_only_hum.demand.target_room_rh_pct == pytest.approx(expected_hum)


def test_lung_demand_thermal_gain_learning_weak_coupling_and_capacity_freezes() -> None:
    """Verify room-to-tent gain EMA learning, no-benefit freeze/recovery, weak-coupling taper, and shading gate."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 -> base cool 22.5 °C
    cool_signals = _make_signals(
        need_cooling=True,
        cooling_saturated=True,
        temp_err=1.5,
        dt_seconds=600.0,
    )

    # 1) Positive EMA learning: room drops 1.0 °C (22.0 -> 21.0), tent drops 0.8 °C (27.0 -> 26.2)
    #    observed gain = 0.8; next_gain = 0.6 * 0.8 + 0.8 * 0.2 = 0.64.
    learn_snap = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.2, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 48.0),
        counters=PersistentCounters(
            climate_loop=ClimateLoopState(
                lung_cool_assist_latched=True,
                room_to_tent_gain=0.6,
                lung_cool_baseline_room_temp_c=22.0,
                lung_cool_baseline_tent_temp_c=27.0,
            ),
        ),
    )
    learn_out = build_lung_room_demand(learn_snap, cool_signals, [])
    assert learn_out.room_to_tent_gain == pytest.approx(0.64)
    assert learn_out.cool_baseline_room_temp_c == pytest.approx(21.0)
    assert learn_out.cool_baseline_tent_temp_c == pytest.approx(26.2)
    assert learn_out.cool_no_benefit is False

    # 2) Zero tent benefit (room drops 0.6 °C, tent stays 27.0 °C): gain nudges downward,
    #    no_benefit latches, and deeper pre-cool stepping freezes when prev_offset_c > 0.
    no_benefit_snap = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.4, 48.0),
        counters=PersistentCounters(
            climate_loop=ClimateLoopState(
                lung_cool_assist_latched=True,
                lung_cool_setpoint_offset_c=1.0,
                room_to_tent_gain=0.6,
                lung_cool_baseline_room_temp_c=22.0,
                lung_cool_baseline_tent_temp_c=27.0,
            ),
        ),
    )
    no_benefit_out = build_lung_room_demand(no_benefit_snap, cool_signals, [])
    expected_down = round(0.6 * 0.8 + MIN_ROOM_TO_TENT_GAIN * 0.2, 3)
    assert no_benefit_out.room_to_tent_gain == pytest.approx(expected_down)
    assert no_benefit_out.cool_no_benefit is True
    assert no_benefit_out.cool_setpoint_offset_c == pytest.approx(1.0)

    # Tent starting to drop clears latched no_benefit even before another 0.5 °C room drop.
    recover_snap = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.7, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.2, 48.0),
        counters=PersistentCounters(
            climate_loop=ClimateLoopState(
                lung_cool_assist_latched=True,
                lung_cool_setpoint_offset_c=1.0,
                room_to_tent_gain=expected_down,
                lung_cool_baseline_room_temp_c=21.4,
                lung_cool_baseline_tent_temp_c=27.0,
                lung_cool_no_benefit=True,
            ),
        ),
    )
    recover_out = build_lung_room_demand(recover_snap, cool_signals, [])
    assert recover_out.cool_no_benefit is False

    # 3) Weak coupling (< 0.5) tapers extra pre-cool depth relative to strong coupling (>= 0.5).
    base_taper_snap = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.5, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 48.0),
    )
    weak_out = build_lung_room_demand(
        replace(
            base_taper_snap,
            counters=PersistentCounters(climate_loop=ClimateLoopState(room_to_tent_gain=0.25)),
        ),
        _make_signals(need_cooling=True, cooling_saturated=True, temp_err=0.4, dt_seconds=3600.0),
        [],
    )
    strong_out = build_lung_room_demand(
        replace(
            base_taper_snap,
            counters=PersistentCounters(climate_loop=ClimateLoopState(room_to_tent_gain=0.8)),
        ),
        _make_signals(need_cooling=True, cooling_saturated=True, temp_err=0.4, dt_seconds=3600.0),
        [],
    )
    assert weak_out.cool_setpoint_offset_c < strong_out.cool_setpoint_offset_c

    # 4) Room cooler at capacity freezes pre-cool stepping at prev_offset_c.
    at_cap_snap = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.5, 48.0),
        counters=PersistentCounters(
            climate_loop=ClimateLoopState(lung_cool_setpoint_offset_c=1.0),
            saturation_active_seconds=(
                ("room_assist:cooler", DEFAULT_APPLIANCE_SATURATION_SECONDS),
            ),
        ),
    )
    at_cap_out = build_lung_room_demand(at_cap_snap, cool_signals, [])
    assert at_cap_out.cool_setpoint_offset_c == pytest.approx(1.0)

    # 5) Shading closes only when outdoor >= 24.0 °C.
    cool_outdoor = build_lung_room_demand(
        replace(base_taper_snap, outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 23.9, 45.0)),
        cool_signals,
        [],
    )
    warm_outdoor = build_lung_room_demand(
        replace(base_taper_snap, outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 24.0, 45.0)),
        cool_signals,
        [],
    )
    assert cool_outdoor.demand is not None and cool_outdoor.demand.close_shading is False
    assert warm_outdoor.demand is not None and warm_outdoor.demand.close_shading is True


@pytest.mark.parametrize(
    ("boost_phase", "throttle_phase", "expect_throttled", "expected_status"),
    [
        (GrowthPhase.EARLY_FLOWER, GrowthPhase.EARLY_VEG, False, LungRoomStatus.VENTILATION_BOOST),
        (GrowthPhase.EARLY_VEG, GrowthPhase.DRYING, True, LungRoomStatus.VENTILATION_THROTTLED),
    ],
)
def test_arbiter_kwl_boost_vs_throttle_precedence_and_multi_tent_precool_summary(
    boost_phase: GrowthPhase,
    throttle_phase: GrowthPhase,
    expect_throttled: bool,
    expected_status: LungRoomStatus,
) -> None:
    """KWL boost vs throttle honors phase sensitivity; pre-cool & hardware-less winners stay exact."""
    kwl_only = SharedLungRoomTargets(ventilation_id="fan.kwl")
    boost_d = _make_demand(
        growbox_id="box_boost",
        phase=boost_phase,
        request_cool=True,
        desired_ventilation_pct=70.0,
        ventilation_boost_axis="cool",
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=75.0,
    )
    throttle_d = _make_demand(
        growbox_id="box_throttle",
        phase=throttle_phase,
        request_humidify=True,
        throttle_ventilation=True,
        min_room_ventilation_pct=15.0,
        max_room_ventilation_pct=75.0,
    )
    arb_fwd = arbitrate_lung_room((boost_d, throttle_d), kwl_only)
    arb_rev = arbitrate_lung_room((throttle_d, boost_d), kwl_only)
    assert arb_fwd == arb_rev
    assert arb_fwd.transient_ventilation_throttled is expect_throttled
    assert arb_fwd.status is expected_status
    assert arb_fwd.winning_growbox_id == ("box_throttle" if expect_throttled else "box_boost")

    # Multi-tent pre-cooling summary aggregates max offset, min base temp, and active AC setpoint.
    pc_a = _make_demand(
        growbox_id="box_a",
        phase=GrowthPhase.EARLY_FLOWER,
        request_cool=True,
        target_room_temp_c=19.5,
        pre_cooling_offset_c=1.0,
        base_cool_room_temp_c=21.5,
    )
    pc_b = _make_demand(
        growbox_id="box_b",
        phase=GrowthPhase.LATE_FLOWER,
        request_cool=True,
        target_room_temp_c=18.5,
        pre_cooling_offset_c=2.25,
        base_cool_room_temp_c=20.5,
    )
    ac_targets = SharedLungRoomTargets(cooler_id="climate.room_ac")
    arb_pc_fwd = arbitrate_lung_room((pc_a, pc_b), ac_targets)
    arb_pc_rev = arbitrate_lung_room((pc_b, pc_a), ac_targets)
    assert arb_pc_fwd == arb_pc_rev
    assert arb_pc_fwd.pre_cooling_active is True
    assert arb_pc_fwd.pre_cooling_offset_c == pytest.approx(2.25)
    assert arb_pc_fwd.pre_cooling_base_temp_c == pytest.approx(20.5)
    assert arb_pc_fwd.pre_cooling_target_temp_c == pytest.approx(18.5)

    # Hardware-less room still reports the demanding box instead of an idle higher-sensitivity box.
    idle_dry = _make_demand(growbox_id="box_dry_idle", phase=GrowthPhase.DRYING)
    active_veg = _make_demand(
        growbox_id="box_veg_cool", phase=GrowthPhase.EARLY_VEG, request_cool=True
    )
    arb_hwless = arbitrate_lung_room((idle_dry, active_veg), SharedLungRoomTargets())
    assert arb_hwless == arbitrate_lung_room((active_veg, idle_dry), SharedLungRoomTargets())
    assert arb_hwless.status is LungRoomStatus.IDLE
    assert arb_hwless.winning_growbox_id == "box_veg_cool"


@pytest.mark.parametrize(
    ("operating_mode", "contact_open", "maint_minutes"),
    [
        (OperatingMode.ADVISOR, False, None),
        (OperatingMode.AUTOPILOT, True, None),
        (OperatingMode.AUTOPILOT, False, 10),
    ],
)
def test_reconcile_advisor_and_tending_preserve_saturation_and_capacity_states(
    operating_mode: OperatingMode,
    contact_open: bool,
    maint_minutes: int | None,
) -> None:
    """Advisor and tending pauses preserve room_assist timers without marking room_ventilation limited."""
    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    snap = make_tick(
        now,
        operating_mode=operating_mode,
        targets=flower,
        temp_c=24.0,
        rh_pct=62.0,
        contact_open=contact_open,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 68.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
        counters=PersistentCounters(
            last_tick_utc=now - timedelta(minutes=5),
            last_door_open_utc=now - timedelta(minutes=2) if contact_open else None,
            saturation_active_seconds=(("room_assist:dehumidifier", 900.0),),
        ),
        config=ControllerConfig(
            auto_tending_enabled=contact_open,
            tent_door_open_delay_seconds=0.0,
        ),
        maintenance_pause_until=(
            now + timedelta(minutes=maint_minutes) if maint_minutes is not None else None
        ),
    )
    raw = evaluate_tick(snap, growbox_id="tent_1")
    if contact_open:
        assert raw.status is ControllerStatus.PAUSED_DOOR_OPEN
    elif maint_minutes is not None:
        assert raw.status is ControllerStatus.PAUSED_MAINTENANCE
    arb_limited = _make_arb_result(
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        status=LungRoomStatus.MOLD_GUARD,
        commands=(
            ActuatorCommand(
                "fan.kwl",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=50.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="arbiter_room_ventilation_boost",
                limit=LimitInfo(
                    kind="lung_room_cap",
                    unconstrained_pct=100.0,
                    applied_pct=50.0,
                    safety_purge_capped=True,
                ),
            ),
        ),
    )
    rec = reconcile_lung_room_assist(
        raw,
        snapshot=snap,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(ventilation_id="fan.kwl"),
            arbitration=arb_limited,
        ),
    )
    assert dict(rec.counters.saturation_active_seconds) == {"room_assist:dehumidifier": 900.0}
    assert rec.capacity_states == raw.capacity_states


@pytest.mark.parametrize(
    ("phase", "temp_c", "rh_pct", "expected_raw_reason", "arb_status", "winner_field"),
    [
        (
            GrowthPhase.SEEDLING,
            24.5,
            45.0,
            "out_of_range_too_dry",
            LungRoomStatus.DEHUMIDIFYING,
            "moisture_winner_id",
        ),
        (
            GrowthPhase.SEEDLING,
            24.5,
            45.0,
            "out_of_range_too_dry",
            LungRoomStatus.VENTILATION_BOOST,
            "ventilation_winner_id",
        ),
        (
            GrowthPhase.LATE_FLOWER,
            23.0,
            65.0,
            "out_of_range_too_humid",
            LungRoomStatus.HUMIDIFYING,
            "moisture_winner_id",
        ),
        (
            GrowthPhase.EARLY_FLOWER,
            28.0,
            50.0,
            "out_of_range_too_warm",
            LungRoomStatus.HEATING,
            "thermal_winner_id",
        ),
        (
            GrowthPhase.EARLY_FLOWER,
            19.0,
            50.0,
            "out_of_range_too_cold",
            LungRoomStatus.COOLING,
            "thermal_winner_id",
        ),
        (
            GrowthPhase.EARLY_FLOWER,
            19.0,
            50.0,
            "out_of_range_too_cold",
            LungRoomStatus.VENTILATION_BOOST,
            "ventilation_winner_id",
        ),
    ],
)
def test_reconcile_sibling_preemption_all_axes_warm_temp_limit_and_optimal_identity(
    phase: GrowthPhase,
    temp_c: float,
    rh_pct: float,
    expected_raw_reason: str,
    arb_status: LungRoomStatus,
    winner_field: str,
) -> None:
    """All four out-of-range axes detect sibling preemption; warm min-temp limit & optimal identity hold."""
    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)
    snap = make_tick(
        now,
        phase=phase,
        temp_c=temp_c,
        rh_pct=rh_pct,
        lung_temp_c=22.0,
        lung_rh_pct=50.0,
        actuators=(),
    )
    raw = evaluate_tick(snap, growbox_id="tent_me")
    assert raw.status is ControllerStatus.OUT_OF_RANGE
    assert raw.reason_key == expected_raw_reason

    arb = _make_arb_result(
        winning_growbox_id="tent_sibling",
        status=arb_status,
        moisture_winner_id="tent_sibling" if winner_field == "moisture_winner_id" else None,
        thermal_winner_id="tent_sibling" if winner_field == "thermal_winner_id" else None,
        ventilation_winner_id="tent_sibling" if winner_field == "ventilation_winner_id" else None,
    )
    rec = reconcile_lung_room_assist(
        raw,
        snapshot=snap,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(
                ventilation_id="fan.kwl",
                dehumidifier_id="dehum.room",
                humidifier_id="hum.room",
                cooler_id="climate.room_ac",
                heater_id="climate.room_heat",
            ),
            arbitration=arb,
        ),
    )
    assert rec.status is ControllerStatus.OUT_OF_RANGE
    assert rec.reason_key == "out_of_range_lung_room_sibling_priority"
    assert rec.climate_conflict == "shared_lung_room_priority"

    # Too-warm tent with room already at/below lung_room_min_temp_c reports temp_limit.
    if expected_raw_reason == "out_of_range_too_warm":
        snap_min_lim = replace(
            snap,
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 50.0),
            config=ControllerConfig(lung_room_min_temp_c=20.0),
        )
        raw_min_lim = evaluate_tick(snap_min_lim, growbox_id="tent_me")
        rec_min_lim = reconcile_lung_room_assist(
            raw_min_lim,
            snapshot=snap_min_lim,
            assist=LungRoomAssistContext(
                targets=SharedLungRoomTargets(cooler_id="climate.room_ac"),
                arbitration=_make_arb_result(winning_growbox_id="tent_me"),
            ),
        )
        assert rec_min_lim.reason_key == "out_of_range_lung_room_temp_limit"

    # In-band optimal tick with idle room returns the exact original TickResult object.
    if expected_raw_reason == "out_of_range_too_cold":
        snap_opt = make_tick(
            now,
            phase=GrowthPhase.EARLY_FLOWER,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=48.0,
            actuators=full_actuators(now),
        )
        raw_opt = evaluate_tick(snap_opt, growbox_id="tent_me")
        assert raw_opt.status is ControllerStatus.OPTIMAL
        rec_opt = reconcile_lung_room_assist(
            raw_opt,
            snapshot=snap_opt,
            assist=LungRoomAssistContext(
                targets=SharedLungRoomTargets(cooler_id="climate.room_ac"),
                arbitration=_make_arb_result(winning_growbox_id="tent_me"),
            ),
        )
        assert rec_opt is raw_opt


def test_arbiter_handles_propagation_phase_and_ranks_below_seedling_and_flower() -> None:
    """Shared Lung-Room arbitration supports PROPAGATION and ranks it below Seedling/Flower."""
    targets = SharedLungRoomTargets(dehumidifier_id="dehum.room", humidifier_id="hum.room")
    prop_demand = _make_demand(
        growbox_id="clone_tent",
        phase=GrowthPhase.PROPAGATION,
        request_humidify=True,
        target_room_rh_pct=60.0,
    )
    seedling_demand = _make_demand(
        growbox_id="seedling_tent",
        phase=GrowthPhase.SEEDLING,
        request_dehumidify=True,
        target_room_dehum_rh_pct=55.0,
    )
    arb = arbitrate_lung_room((prop_demand, seedling_demand), targets)
    assert arb.moisture_winner_id == "seedling_tent"
    assert arb.winning_growbox_id == "seedling_tent"

    solo = arbitrate_lung_room((prop_demand,), targets)
    assert solo.winning_growbox_id == "clone_tent"
    assert solo.status is LungRoomStatus.HUMIDIFYING


def test_lung_room_mold_breach_release_hysteresis_and_advisor_statelessness() -> None:
    """Room mold breach latches at > max RH, clears at <= max - 1.5% or None, and skips Advisor."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    cfg = ControllerConfig(lung_room_max_rh_pct=60.0)

    def _run(
        rh: float | None,
        *,
        prev_latched: bool = False,
        mode: OperatingMode = OperatingMode.AUTOPILOT,
        condensation: bool = False,
    ) -> LungDemandOutcome:
        room_metrics = (
            compute_psychrometrics(20.0, rh, leaf_temp_c=10.0 if condensation else 19.5)
            if rh is not None
            else (compute_psychrometrics(20.0, 96.0, leaf_temp_c=19.0) if condensation else None)
        )
        snap = make_tick(
            now,
            operating_mode=mode,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, rh),
            counters=PersistentCounters(
                climate_loop=ClimateLoopState(room_mold_breach_latched=prev_latched)
            ),
            config=cfg,
        )
        return build_lung_room_demand(
            snap,
            LungDemandSignals(
                growbox_id="box_a",
                is_lights_on=True,
                lung_metrics=room_metrics,
                window_open=False,
                need_cooling=False,
                need_heating=False,
                need_drying=False,
                need_humidifying=False,
                mold_risk=False,
                dehum_heat_blocked=False,
                cooling_saturated=False,
                drying_saturated=False,
            ),
            [],
        )

    # 1) Entry at 60.5% > 60.0% sets breach and latch.
    entered = _run(60.5)
    assert entered.demand is not None and entered.demand.room_mold_breach is True
    assert entered.room_mold_breach_latched is True

    # 2) Inside (58.5, 60.0] holds room_mold_breach=True while latched.
    held = _run(59.0, prev_latched=True)
    assert held.demand is not None and held.demand.room_mold_breach is True
    assert held.room_mold_breach_latched is True

    # 3) At <= 58.5% (60.0 - 1.5) or offline RH sensor (None) releases cleanly.
    released = _run(58.5, prev_latched=True)
    assert released.demand is not None and released.demand.room_mold_breach is False
    assert released.room_mold_breach_latched is False

    offline = _run(None, prev_latched=True)
    assert offline.demand is not None and offline.demand.room_mold_breach is False
    assert offline.room_mold_breach_latched is False

    # 4) Pure low-RH condensation triggers breach without latching RH hysteresis, while
    # concurrent high-RH + condensation preserves room_mold_breach_latched=True.
    cond = _run(59.0, condensation=True)
    assert cond.demand is not None and cond.demand.room_mold_breach is True
    assert cond.room_mold_breach_latched is False

    cond_high_rh = _run(96.0, condensation=True)
    assert cond_high_rh.demand is not None and cond_high_rh.demand.room_mold_breach is True
    assert cond_high_rh.room_mold_breach_latched is True

    # 5) Advisor mode ignores frozen room_mold_breach_latched=True.
    adv = _run(59.0, prev_latched=True, mode=OperatingMode.ADVISOR)
    assert adv.demand is not None and adv.demand.room_mold_breach is False
    assert adv.room_mold_breach_latched is False
