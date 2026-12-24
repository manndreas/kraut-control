"""Tests for multi-tent Lung-Room arbitration, KWL bounds, quiet hours, and assist."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    EnergyCounters,
    GrowthPhase,
    LungRoomAssistContext,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
)

from ._helpers import full_actuators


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
    assert arb.all_standby is False
    assert arb.winning_growbox_id == "tent_late_flower"
    assert arb.effective_max_room_rh_pct == 58.0
    cmds = {c.role: c for c in arb.commands}
    assert cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
    assert cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert cmds[ActuatorRole.COOLER].turn_on is True
    assert cmds[ActuatorRole.HEATER].turn_on is False
    assert cmds[ActuatorRole.ROOM_VENTILATION].turn_on is True
    assert cmds[ActuatorRole.SHADING_COVER].turn_on is True

    # Single veg tent alone gets humidification + ventilation throttle
    veg_only = arbitrate_lung_room([veg_demand], targets)
    assert veg_only.transient_ventilation_throttled is True
    veg_cmds = {c.role: c for c in veg_only.commands}
    assert veg_cmds[ActuatorRole.HUMIDIFIER].turn_on is True
    assert veg_cmds[ActuatorRole.ROOM_VENTILATION].turn_on is False

    # Open window pauses all active room conditioning
    win_open = LungRoomDemand(
        growbox_id="tent_veg",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        window_open=True,
        request_heat=True,
    )
    arb_win = arbitrate_lung_room([win_open], targets)
    assert arb_win.window_open_paused is True
    assert all(not c.turn_on for c in arb_win.commands)

    # All tents in Standby / Advisor -> all_standby=True
    adv_only = LungRoomDemand(
        growbox_id="tent_adv",
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    arb_stby = arbitrate_lung_room([adv_only], targets)
    assert arb_stby.all_standby is True
    assert arb_stby.commands == ()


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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 56.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 95.0),
            actuators=full_actuators(now),
        )
    )
    assert dry_sat_res.lung_room_demand is not None
    assert dry_sat_res.lung_room_demand.request_cool is False
    assert dry_sat_res.lung_room_demand.request_dehumidify is True

    # Cooling saturated (lung room warm 26.5 °C, dry 25% RH) while drying authority is healthy:
    # must request lung-room cooling, NOT lung-room dehumidifying!
    cool_sat_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 54.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 26.5, 25.0),
            actuators=full_actuators(now),
        )
    )
    assert cool_sat_res.lung_room_demand is not None
    assert cool_sat_res.lung_room_demand.request_cool is True
    assert cool_sat_res.lung_room_demand.request_dehumidify is False

    # 2) Pre-dark purge (17:50 with 06:00-18:00 schedule):
    # Strong cooling (30.5 °C) isn't capped at 70%, and P1 thermal override (38 °C) outranks P2
    pre_dark_warm = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 30.5, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
            actuators=full_actuators(now),
        )
    )
    exh_warm = next(c for c in pre_dark_warm.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_warm.level_pct == 100.0
    assert exh_warm.reason_key == "pre_dark_purge"

    pre_dark_hot = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 38.0, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.0, 45.0),
            actuators=(),
        )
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.5, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.5, 55.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 10.0, 50.0),
            config=bedroom_cfg,
        )
    )
    assert res_floor.lung_room_demand is not None
    assert res_floor.lung_room_demand.request_cool is False
    assert res_floor.lung_room_demand.desired_ventilation_pct is None

    # 2) Bedroom at 21.5 °C (> 20.0 °C floor), cooling saturated: target clamped >= 20.0 °C
    res_cool_clamp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.DRYING),  # 18-20 °C -> low-1.5 = 16.5
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 56.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.5, 52.0),
            config=bedroom_cfg,
        )
    )
    assert res_cool_clamp.lung_room_demand is not None
    assert res_cool_clamp.lung_room_demand.request_cool is True
    assert res_cool_clamp.lung_room_demand.target_room_temp_c == pytest.approx(20.0)

    # 3) P1 room_mold_breach (72% RH) STILL overrides P4 comfort floor to protect walls!
    res_mold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.5, 72.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 10.0, 50.0),
            config=bedroom_cfg,
        )
    )
    assert res_mold.lung_room_demand is not None
    assert res_mold.lung_room_demand.room_mold_breach is True
    assert res_mold.lung_room_demand.desired_ventilation_pct == pytest.approx(100.0)

    # 4) Room >= 22.0 °C ceiling blocks active heating; at 20.5 °C target clamps <= 22.0 °C
    res_heat_blocked = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 48.0),
            config=bedroom_cfg,
        )
    )
    assert res_heat_blocked.lung_room_demand is not None
    assert res_heat_blocked.lung_room_demand.request_heat is False

    res_heat_clamp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 48.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 35.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 42.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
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

    # 2) P3 cooling/dehum boost respects comfort ceiling max_room_ventilation_pct (55%)
    res_p3 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 52.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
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

    # 3) P1 room_mold_breach overrides max_room_ventilation_pct up to 100%
    res_p1 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 72.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.0, 62.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.5, 55.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 25.0, 45.0),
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
    cmds_q = {c.actuator_id: c for c in arb_quiet.commands}
    assert cmds_q["select.meltem"].turn_on is True
    assert cmds_q["select.meltem"].level_pct == 25.0
    assert cmds_q["select.meltem"].reason_key == "arbiter_quiet_hours_cap"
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
    cmds_crop = {c.actuator_id: c for c in arb_crop.commands}
    assert cmds_crop["select.meltem"].level_pct == 75.0
    assert cmds_crop["select.meltem"].reason_key == "arbiter_room_ventilation_boost"
    assert cmds_crop["switch.room_dehum"].turn_on is True


def test_reconcile_lung_room_assist_status_reasons_and_unmet_demand() -> None:
    """Verify pure-engine Lung-Room assist reconciliation for status, reasons & unmet demand."""
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        LungRoomArbitrationResult,
        LungRoomAssistContext,
        LungRoomStatus,
        reconcile_lung_room_assist,
    )
    from custom_components.kraut_control.engine.models import UnmetDemandCounters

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
    snap_cold = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 50.0),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            unmet_demand=UnmetDemandCounters(unmet_heating_hours=1.0),
        ),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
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
    snap_temp_lim = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 50.0),
        config=ControllerConfig(lung_room_max_temp_c=20.5),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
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
    snap_dry = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=seedling,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 45.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 44.0),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            unmet_demand=UnmetDemandCounters(unmet_humidify_hours=2.0),
        ),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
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

    snap_rh_lim = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=seedling,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 45.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 62.0),
        config=ControllerConfig(lung_room_max_rh_pct=62.0),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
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
    snap_standby = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.STANDBY,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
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


def test_arbiter_priority_safety_thermal_p1_quiet_isolation_and_vent_assist() -> None:
    """Verify arbiter priority safety, P1 thermal override, quiet isolation, and KWL reconciliation."""
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        LungRoomArbitrationResult,
        LungRoomAssistContext,
        LungRoomStatus,
        deduplicate_commands,
        reconcile_lung_room_assist,
    )
    from custom_components.kraut_control.engine.models import UnmetDemandCounters

    now = datetime(2026, 7, 15, 23, 30, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=30)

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
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 33.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.0, 48.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 18.0, 50.0),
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

    # Target room temp is clamped into [min, max] on both sides, and dehum setpoint >= 30%
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)
    clamp_tick = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=seedling,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.0, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.5, 50.0),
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
    snap_cold_lim = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 72.0),
        config=ControllerConfig(lung_room_max_temp_c=20.5),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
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
    snap_humid = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 68.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 66.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 12.0, 45.0),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            unmet_demand=UnmetDemandCounters(unmet_dehumidify_hours=1.5),
        ),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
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
    from custom_components.kraut_control.engine import (
        LungRoomArbitrationResult,
        LungRoomAssistContext,
        LungRoomStatus,
        VentilationRecoveryType,
        reconcile_lung_room_assist,
    )

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(minutes=20)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # Case A in Lung Room: Warm & dry tent constrained by dry intake triggers early req_cool
    snap_conflict = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.2, 48.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.5, 34.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 18.0, 35.0),
        config=ControllerConfig(min_room_ventilation_pct=20.0, max_room_ventilation_pct=80.0),
        counters=PersistentCounters(last_tick_utc=prev),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0),),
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
    snap_cold_wet = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.0, 67.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 66.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 12.0, 45.0),
        config=ControllerConfig(
            lung_room_max_rh_pct=70.0,
            lung_room_ventilation_recovery_type=VentilationRecoveryType.NONE,
            min_room_ventilation_pct=20.0,
            max_room_ventilation_pct=80.0,
        ),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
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
    snap_dry_tent = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=resolve_effective_targets(GrowthPhase.SEEDLING),
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 45.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 44.0),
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


def test_latched_lung_room_assist_and_room_appliance_cycle_guards() -> None:
    """Verify Lung-Room demand latches prevent flapping and room appliances honor min-on/off."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 21-25, base cool = 19.5 °C
    exh = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 50.0),)

    # 1) Cooling demand latch: tent 26.0 °C, room 25.2 °C (delta = 0.8 K <= 1.2 K -> saturated)
    t1 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.2, 48.0),
            actuators=exh,
        )
    )
    assert t1.lung_room_demand is not None
    assert t1.lung_room_demand.request_cool is True
    assert t1.counters.climate_loop.lung_cool_assist_latched is True

    # Room cools to 23.5 °C (delta = 2.5 K > 1.2 K, cooling_saturated=False), tent still 26.0 °C:
    # latch MUST keep request_cool=True until tent recovers or room hits target (19.5 °C)!
    t2 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.5, 48.0),
            actuators=exh,
            counters=t1.counters,
        )
    )
    assert t2.lung_room_demand is not None
    assert t2.lung_room_demand.request_cool is True
    assert t2.counters.climate_loop.lung_cool_assist_latched is True

    # Tent recovers inside band (24.5 °C) -> latch releases cleanly!
    t3 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 48.0),
            actuators=exh,
            counters=t2.counters,
        )
    )
    assert t3.lung_room_demand is not None
    assert t3.lung_room_demand.request_cool is False
    assert t3.counters.climate_loop.lung_cool_assist_latched is False

    # 2) Dehumidification demand latch: tent 23.0 °C / 58% RH, room 23.0 °C / 57% RH (AH delta ~0.2)
    d1 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.0, 57.0),
            actuators=exh,
        )
    )
    assert d1.lung_room_demand is not None
    assert d1.lung_room_demand.request_dehumidify is True
    assert d1.counters.climate_loop.lung_dehum_assist_latched is True

    # Room dries to 53% RH (AH delta > 0.6 g/m³, still above AH-matched room target ~50.7% RH),
    # tent still 58% RH -> latch holds dehum assist until room hits AH-matched target!
    d2 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.0, 53.0),
            actuators=exh,
            counters=d1.counters,
        )
    )
    assert d2.lung_room_demand is not None
    assert d2.lung_room_demand.request_dehumidify is True
    assert d2.counters.climate_loop.lung_dehum_assist_latched is True

    # Room hits dehum target RH (44% <= 45% low) -> latch releases cleanly!
    d3 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.0, 44.0),
            actuators=exh,
            counters=d2.counters,
        )
    )
    assert d3.lung_room_demand is not None
    assert d3.lung_room_demand.request_dehumidify is False
    assert d3.counters.climate_loop.lung_dehum_assist_latched is False

    # 3) Arbiter room-appliance min-on / min-off cycle guards (separate entities + mutual exclusion)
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

    # Opposing mutual exclusion: heater held ON by min_on blocks P3 cooler; dehum held ON blocks P3 hum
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

    # Single-side targets (only one of the pair configured) also honor cycle guard cleanly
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

    # 4) Shared dual-mode climate entity preserves active mode during min_on and blocks min_off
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

    # After min_off expires (10 min ago), dual-mode starts cleanly; staying in same mode during
    # min_on passes through cleanly; and separate entity after min_on expires turns off cleanly.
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


def test_dynamic_lung_room_cooling_setpoint_and_floors() -> None:
    """Verify rate-limited dynamic pre-cooling below room temp, floored by min/dew-point."""
    from tools.simulate_climate import run_simulation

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
            TickSnapshot(
                now_utc=now,
                local_time=time(12, step),
                operating_mode=OperatingMode.AUTOPILOT,
                targets=hot_veg,
                growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.0, 55.0),
                lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 50.0),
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
        TickSnapshot(
            now_utc=t0 + timedelta(minutes=22),
            local_time=time(12, 22),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=hot_veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.1, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 50.0),
            actuators=exh,
            counters=counters,
        )
    )
    assert held.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(
        counters.climate_loop.lung_cool_setpoint_offset_c
    )

    # 3) Once tent returns in band (25.5 °C), offset releases slowly at 0.5 °C / 10 min
    released = evaluate_tick(
        TickSnapshot(
            now_utc=t0 + timedelta(minutes=32),
            local_time=time(12, 32),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=hot_veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.5, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 50.0),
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
        TickSnapshot(
            now_utc=t0 + timedelta(minutes=10),
            local_time=time(12, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=hot_veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.5, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 80.0),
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
        TickSnapshot(
            now_utc=t0 + timedelta(minutes=10),
            local_time=time(12, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=hot_veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.0, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 45.0),
            config=ControllerConfig(lung_room_min_temp_c=20.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 62.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
            actuators=tent_with_heat_hum,
        )
    )
    assert mild_cold.lung_room_demand is not None
    assert mild_cold.lung_room_demand.request_heat is False

    # Larger deficit (-1.5 °C) escalates to room heating with error-driven target (25.0 + 1.5 = 26.5 °C)
    # and warm outdoor air (26 °C) boosts KWL!
    deep_cold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 62.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 45.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 26.0, 40.0),
            config=ControllerConfig(lung_room_max_temp_c=28.0),
            actuators=tent_with_heat_hum,
        )
    )
    assert deep_cold.lung_room_demand is not None
    assert deep_cold.lung_room_demand.request_heat is True
    assert deep_cold.lung_room_demand.target_room_temp_c == pytest.approx(26.5)
    assert deep_cold.lung_room_demand.desired_ventilation_pct == pytest.approx(75.0)

    # 2) With tent humidifier + mild dry deficit (VPD err < 0.20, RH deficit < 6%): room hum staged OFF
    mild_dry = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 48.0),
            actuators=tent_with_heat_hum,
        )
    )
    assert mild_dry.lung_room_demand is not None
    assert mild_dry.lung_room_demand.request_humidify is False

    # Severe dry deficit escalates to room hum; moist outdoor air boosts KWL (instead of throttling!)
    severe_dry = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 35.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 35.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 22.0, 65.0),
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
    arb_cool = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=19.5,
            ),
            LungRoomDemand(
                growbox_id="t2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=17.5,
            ),
        ),
        targets,
    )
    cool_cmd = next(c for c in arb_cool.commands if c.role is ActuatorRole.COOLER)
    assert cool_cmd.level_pct == pytest.approx(17.5)

    # Same direction heating picks max (24.5 °C)
    arb_heat = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_heat=True,
                target_room_temp_c=21.5,
            ),
            LungRoomDemand(
                growbox_id="t2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.SEEDLING,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_heat=True,
                target_room_temp_c=24.5,
            ),
        ),
        targets,
    )
    heat_cmd = next(c for c in arb_heat.commands if c.role is ActuatorRole.HEATER)
    assert heat_cmd.level_pct == pytest.approx(24.5)

    # 2) Same-tier opposing thermal: veg 3.0 °C too hot beats late-flower 0.1 °C too cold!
    arb_err = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="t_flower",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_heat=True,
                thermal_error_c=0.1,
                target_room_temp_c=22.0,
            ),
            LungRoomDemand(
                growbox_id="t_veg",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                thermal_error_c=3.0,
                target_room_temp_c=19.0,
            ),
        ),
        targets,
    )
    assert any(c.role is ActuatorRole.COOLER and c.turn_on for c in arb_err.commands)
    assert not any(c.role is ActuatorRole.HEATER and c.turn_on for c in arb_err.commands)

    # 3) Cross-tier: P1 always dominates P3 regardless of error magnitude!
    arb_p1 = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="t_p1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_heat=True,
                thermal_error_c=0.1,
                target_room_temp_c=22.0,
            ),
            LungRoomDemand(
                growbox_id="t_p3",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                thermal_error_c=5.0,
                target_room_temp_c=18.0,
            ),
        ),
        targets,
    )
    assert any(c.role is ActuatorRole.HEATER and c.turn_on for c in arb_p1.commands)
    assert not any(c.role is ActuatorRole.COOLER and c.turn_on for c in arb_p1.commands)


def test_ah_projected_room_rh_setpoints() -> None:
    """Verify room humidifier and dehumidifier setpoints project tent target AH to room temp."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    drying = resolve_effective_targets(GrowthPhase.DRYING)  # 18-20 °C (mid 19), RH 55-62 (mid 58.5)

    # Warmer room (24 °C) feeding cooler tent (19 °C / 58.5% RH target -> ~43.5% RH at 24 °C):
    # room humidifier target drops to ~43.5% instead of fixed 58.5%!
    warm_room_tick = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 35.0),
        )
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0, co2_ppm=360.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 18.0, 50.0),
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
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 22, 0, tzinfo=UTC),
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 50.0, co2_ppm=360.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 18.0, 50.0),
            config=cfg,
        )
    )
    assert dark_low.lung_room_demand is not None
    assert dark_low.lung_room_demand.request_co2_ventilation is False

    # 3) High occupied-room CO2 (1350 ppm > 1200 ppm) boosts even during lights-off, capped in quiet
    high_co2 = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 23, 0, tzinfo=UTC),
            local_time=time(23, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 50.0, co2_ppm=1350.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 18.0, 50.0),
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
    heat_snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 58.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 55.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 26.0, 45.0),
        config=cfg,
        counters=prev_counters,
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
    hum_snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.5, 35.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 35.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 22.0, 70.0),
        config=cfg,
        counters=prev_counters,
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
    co2_hot_snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.5, 52.0, co2_ppm=350.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 26.0, 50.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 32.0, 45.0),
        config=cfg,
        counters=prev_counters,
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.2, 56.0, co2_ppm=340.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.5, 55.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 31.0, 72.0),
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
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        LungRoomArbitrationResult,
        LungRoomAssistContext,
        LungRoomStatus,
        reconcile_lung_room_assist,
    )

    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25, night 20-21
    # 18:05 is 5 min into dark period: interpolated band ~23.56-24.56 °C (not raw night 20-21 °C!)
    now = datetime(2026, 6, 15, 18, 5, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=5)
    snap = TickSnapshot(
        now_utc=now,
        local_time=time(18, 5),
        local_dt=now,
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.4, 48.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 46.0),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            saturation_active_seconds=(("room_assist:cooler", 1500.0),),
        ),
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
    from dataclasses import replace as dc_replace

    forced_raw = dc_replace(
        raw,
        lung_room_demand=dc_replace(raw.lung_room_demand, request_cool=True)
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
    from custom_components.kraut_control.engine import (
        LungRoomAssistContext,
        LungRoomStatus,
        reconcile_lung_room_assist,
    )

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
    snap_a = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=resolve_effective_targets(GrowthPhase.LATE_FLOWER),  # day 22-24 °C
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.6, 45.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 45.0),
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
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        LungRoomStatus,
        deduplicate_commands,
    )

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
    from dataclasses import replace as dc_replace

    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        LungRoomArbitrationResult,
        LungRoomAssistContext,
        LungRoomStatus,
        reconcile_lung_room_assist,
    )
    from custom_components.kraut_control.engine.tick_status import resolve_result_temp_band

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
    snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        local_dt=now,
        operating_mode=OperatingMode.AUTOPILOT,
        targets=resolve_effective_targets(GrowthPhase.EARLY_FLOWER),
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, None, None),
        actuators=(),
        counters=PersistentCounters(last_tick_utc=now - timedelta(seconds=300)),
        config=ControllerConfig(lights_on_time=time(6, 0)),
    )
    raw = evaluate_tick(snap)
    # Force is_lights_on mismatch to cover resolve_result_temp_band fallback branch
    mismatched_res = dc_replace(raw, is_lights_on=not raw.is_lights_on)
    assert resolve_result_temp_band(snap, mismatched_res) == snap.targets.night_temp_c

    legacy_demand = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        desired_ventilation_pct=80.0,
        ventilation_boost_axis=None,
    )
    arb_vent = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=65.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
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
        dc_replace(raw, lung_room_demand=legacy_demand),
        snapshot=snap,
        assist=LungRoomAssistContext(targets=targets, arbitration=arb_vent),
    )
    assert rec_vent.status is ControllerStatus.COOLING_ACTIVE

    # Window-open paused arbitration with missing room sensors keeps original out-of-range reason
    arb_win = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=65.0,
        window_open_paused=True,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.PAUSED_WINDOW_OPEN,
    )
    rec_win = reconcile_lung_room_assist(
        dc_replace(
            raw,
            status=ControllerStatus.OUT_OF_RANGE,
            reason_key="out_of_range_too_warm",
            lung_room_metrics=None,
        ),
        snapshot=snap,
        assist=LungRoomAssistContext(targets=targets, arbitration=arb_win),
    )
    assert rec_win.reason_key == "out_of_range_too_warm"
