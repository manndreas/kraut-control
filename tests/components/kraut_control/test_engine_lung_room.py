"""Tests for multi-tent Lung-Room arbitration, KWL bounds, quiet hours, and assist."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    GrowthPhase,
    LungRoomDemand,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_tick,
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

    # 3) CO2 solenoid valve turns OFF immediately during maintenance pause (no min_on_cycle_guard!)
    co2_just_on = ActuatorStateSnapshot(
        "switch.co2",
        ActuatorRole.CO2_VALVE,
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
            actuators=(co2_just_on,),
            counters=PersistentCounters(
                energy_kwh_current_run=1.0,
                last_tick_utc=now - timedelta(seconds=60),
            ),
            maintenance_pause_until=now + timedelta(minutes=10),
        )
    )
    co2_cmd = next(c for c in tend_res.commands if c.role is ActuatorRole.CO2_VALVE)
    assert co2_cmd.turn_on is False
    assert co2_cmd.reason_key == "paused_tending"
    # Negative power_w reading must not decrement run energy
    assert tend_res.counters.energy_kwh_current_run == pytest.approx(1.0)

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
        UnmetDemandCounters,
        reconcile_lung_room_assist,
    )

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

    # 4) Room already at max_room_temp_c -> honest temp limit reason
    snap_temp_lim = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
        config=ControllerConfig(lung_room_max_temp_c=26.0),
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


def test_r2_arbiter_priority_safety_thermal_p1_quiet_isolation_and_vent_assist() -> None:
    """Verify R2-04/R2-05/R2-06/R2-07/R2-10 arbiter safety, P1 thermal, and KWL reconciliation."""
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        LungRoomArbitrationResult,
        LungRoomAssistContext,
        LungRoomStatus,
        UnmetDemandCounters,
        reconcile_lung_room_assist,
    )
    from custom_components.kraut_control.engine.arbiter import _deduplicate_commands

    now = datetime(2026, 7, 15, 23, 30, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=30)

    # R2-04 (1): _deduplicate_commands never lets P3 turn_on=True override a P1 safety cutoff
    dedup = _deduplicate_commands(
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

    dedup_rev = _deduplicate_commands(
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

    # R2-04 (2 & 3): P1 cooling emits P1 mutual_exclusion_guard OFF on separate heater,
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

    # R2-05: Tent thermal override (> 31 °C) escalates demand to P1 and overrides quiet hours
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

    # R2-07: P3 tent's 75% boost must not piggyback on another tent's P1 45% quiet override
    mixed_quiet = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_p1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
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

    # R2-07: Target room temp is clamped into [min, max] on both sides, and dehum setpoint >= 30%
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
                request_dehumidify=True,
                max_room_rh_pct=32.0,
            ),
        ),
        SharedLungRoomTargets(dehumidifier_id="humidifier.room_dehum"),
    )
    assert low_rh_arb.commands[0].level_pct == pytest.approx(30.0)

    # R2-06 (1): Lung-Room MOLD_GUARD must not mask thermal unassisted reasons (too_cold)
    snap_cold_lim = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 72.0),
        config=ControllerConfig(lung_room_max_temp_c=26.0),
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

    # R2-06 (2): Active KWL ventilation boost counts as dehum assist & rolls back unmet_demand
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

    # Reconciling room humidification & AC assist credits room-side saturation counters when severe
    rec_sat = reconcile_lung_room_assist(
        tick_a,
        snapshot=snap_conflict,
        assist=LungRoomAssistContext(targets=targets_with_ac, arbitration=arb_with_ac),
    )
    assert rec_sat.counters.unmet_demand.saturated_humidify_hours > 0.0
    assert rec_sat.counters.unmet_demand.saturated_cooling_hours > 0.0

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
