"""Tests for appliance hysteresis latches, day/night transitions, pre-dark purge, and dimming."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    GrowthPhase,
    LightIntensityMode,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    TickResult,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
    resolve_manual_targets,
)
from custom_components.kraut_control.engine.appliances import (
    apply_heat_limited_light_dimming,
    compute_heat_limited_light_cut,
)
from custom_components.kraut_control.engine.climate_needs import (
    PRE_DARK_PURGE_FULL_RH_EXCESS_PCT,
    _urgency_share,
    evaluate_climate_needs,
    evaluate_pre_dark_purge_need,
    evaluate_vpd_temp_headroom,
    transition_feedforward_suppression,
)
from custom_components.kraut_control.engine.controller import _build_tick_context
from tools.simulate_climate import run_simulation

from ._helpers import make_tick


def _cmd(result: TickResult, role: ActuatorRole) -> ActuatorCommand:
    """Return the unique command for ``role`` in ``result``."""
    matches = [c for c in result.commands if c.role is role]
    assert len(matches) == 1, f"Expected 1 command for {role.value}, got {len(matches)}"
    return matches[0]


def _cmds_by_role(result: TickResult) -> dict[ActuatorRole, ActuatorCommand]:
    """Map each actuator role in ``result`` to its unique command."""
    mapped: dict[ActuatorRole, ActuatorCommand] = {}
    for cmd in result.commands:
        assert cmd.role not in mapped, f"Duplicate command for {cmd.role.value}"
        mapped[cmd.role] = cmd
    return mapped


def _assert_mutual_exclusion(result: TickResult) -> None:
    """Verify thermal and moisture appliance pairs never command or latch simultaneously."""
    cmds = _cmds_by_role(result)
    heater = cmds.get(ActuatorRole.HEATER)
    cooler = cmds.get(ActuatorRole.COOLER)
    assert not (heater is not None and heater.turn_on and cooler is not None and cooler.turn_on), (
        f"Simultaneous heat and cool: heater={heater}, cooler={cooler}"
    )
    hum = cmds.get(ActuatorRole.HUMIDIFIER)
    dehum = cmds.get(ActuatorRole.DEHUMIDIFIER)
    assert not (hum is not None and hum.turn_on and dehum is not None and dehum.turn_on), (
        f"Simultaneous hum and dehum: hum={hum}, dehum={dehum}"
    )
    loop = result.counters.climate_loop
    assert not (loop.heater_latched and loop.cooler_latched)
    assert not (loop.humidifier_latched and loop.dehumidifier_latched)


def test_tent_thermal_appliance_hysteresis_latches_and_safety_clears() -> None:
    """Cooler and heater stay latched until band midpoint; tending/standby clear latches cleanly."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    changed = now - timedelta(minutes=10)
    flower = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER
    )  # day 24-25 (mid 24.5), RH 48-52 (mid 50), VPD 1.2-1.4 (mid 1.3)

    # 1) Cooler latches ON above band high (26.0 °C), stays ON inside band above midpoint (24.8 °C),
    # releases at midpoint (24.5 °C), and does NOT re-latch during min_on_cycle_guard tail.
    cool_start = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.0,
            rh_pct=50.0,
            lung_temp_c=26.0,
            lung_rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, False, last_changed_at=changed
                ),
            ),
        )
    )
    cool_start_cmd = _cmd(cool_start, ActuatorRole.COOLER)
    assert cool_start_cmd.turn_on is True
    assert cool_start_cmd.reason_key == "active_cooling"
    assert cool_start.counters.climate_loop.cooler_latched is True
    _assert_mutual_exclusion(cool_start)

    # Inside band (24.8 °C > 24.5 °C midpoint): latch holds cooler ON.
    cool_hold = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=flower,
            temp_c=24.8,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, True, last_changed_at=changed
                ),
            ),
            counters=cool_start.counters,
        )
    )
    assert _cmd(cool_hold, ActuatorRole.COOLER).turn_on is True
    assert cool_hold.counters.climate_loop.cooler_latched is True
    assert cool_hold.status is ControllerStatus.COOLING_ACTIVE

    # Crossed midpoint (24.5 °C <= 24.5 °C): even if min_on_cycle_guard keeps relay ON, latch clears.
    cool_min_on_tail = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent",
                    ActuatorRole.COOLER,
                    True,
                    last_changed_at=now + timedelta(seconds=30),
                ),
            ),
            counters=cool_hold.counters,
        )
    )
    tail_cmd = _cmd(cool_min_on_tail, ActuatorRole.COOLER)
    assert tail_cmd.turn_on is True
    assert tail_cmd.reason_key == "min_on_cycle_guard"
    assert cool_min_on_tail.counters.climate_loop.cooler_latched is False

    # Past min-on at exact midpoint (24.5 °C): cooler releases OFF, and stays OFF unlatched at 24.8 °C.
    cool_release = evaluate_tick(
        make_tick(
            now + timedelta(seconds=90),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, True, last_changed_at=changed
                ),
            ),
            counters=cool_hold.counters,
        )
    )
    assert _cmd(cool_release, ActuatorRole.COOLER).turn_on is False
    assert cool_release.counters.climate_loop.cooler_latched is False

    cool_deadband = evaluate_tick(
        make_tick(
            now + timedelta(seconds=120),
            targets=flower,
            temp_c=24.8,
            rh_pct=50.0,
            lung_temp_c=26.0,
            lung_rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, False, last_changed_at=changed
                ),
            ),
            counters=cool_release.counters,
        )
    )
    assert _cmd(cool_deadband, ActuatorRole.COOLER).turn_on is False
    assert cool_deadband.counters.climate_loop.cooler_latched is False

    # 2) Heater latches ON below band low (23.0 °C), stays ON below midpoint (24.2 °C),
    # releases at midpoint (24.5 °C), and clears immediately on Standby / Tending.
    heat_start = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=23.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed
                ),
            ),
        )
    )
    heat_start_cmd = _cmd(heat_start, ActuatorRole.HEATER)
    assert heat_start_cmd.turn_on is True
    assert heat_start_cmd.reason_key == "heating"
    assert heat_start.counters.climate_loop.heater_latched is True

    heat_hold = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=flower,
            temp_c=24.2,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=changed
                ),
            ),
            counters=heat_start.counters,
        )
    )
    assert _cmd(heat_hold, ActuatorRole.HEATER).turn_on is True
    assert heat_hold.counters.climate_loop.heater_latched is True

    heat_release = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=changed
                ),
            ),
            counters=heat_hold.counters,
        )
    )
    assert _cmd(heat_release, ActuatorRole.HEATER).turn_on is False
    assert heat_release.counters.climate_loop.heater_latched is False

    # Unlatched inside band (24.2 °C with in-band VPD ~1.26 kPa at 49% RH) stays in deadband.
    heat_deadband = evaluate_tick(
        make_tick(
            now + timedelta(seconds=90),
            targets=flower,
            temp_c=24.2,
            rh_pct=49.0,
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed
                ),
            ),
            counters=heat_release.counters,
        )
    )
    assert _cmd(heat_deadband, ActuatorRole.HEATER).turn_on is False
    assert heat_deadband.counters.climate_loop.heater_latched is False

    # Mutual exclusion: a sudden cross-band reversal clears the opposing latch immediately.
    paired_thermal = (
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, True, last_changed_at=changed),
    )
    reverse_to_heat = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            targets=flower,
            temp_c=23.0,
            rh_pct=50.0,
            actuators=paired_thermal,
            counters=PersistentCounters(climate_loop=ClimateLoopState(cooler_latched=True)),
        )
    )
    _assert_mutual_exclusion(reverse_to_heat)
    assert _cmd(reverse_to_heat, ActuatorRole.COOLER).turn_on is False
    assert _cmd(reverse_to_heat, ActuatorRole.HEATER).turn_on is True
    assert reverse_to_heat.counters.climate_loop.cooler_latched is False
    assert reverse_to_heat.counters.climate_loop.heater_latched is True

    # Tending & Standby clear all latches cleanly
    tending_clear = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            targets=flower,
            temp_c=22.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=changed
                ),
            ),
            counters=heat_hold.counters,
            maintenance_pause_until=now + timedelta(minutes=20),
        )
    )
    assert _cmd(tending_clear, ActuatorRole.HEATER).turn_on is False
    assert tending_clear.counters.climate_loop.heater_latched is False

    standby_clear = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=22.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=changed
                ),
            ),
            counters=heat_hold.counters,
        )
    )
    assert standby_clear.commands == ()
    assert standby_clear.counters.climate_loop.heater_latched is False

    # 3) Closed-loop simulator confirms bounded tent cooler transitions without edge flapping
    hyst_sim = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=23.5,
        lung_rh_pct=46.0,
        led_heat_c_min=0.95,
    )
    assert hyst_sim.cooler_on_ticks > 0
    assert hyst_sim.cooler_transitions <= 20
    assert hyst_sim.simultaneous_heat_and_cool_ticks == 0


def test_tent_humidity_appliance_hysteresis_latches_and_purge_clears() -> None:
    """Dehumidifier and humidifier stay latched across VPD/RH midpoints and clear on guards/purge."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    changed = now - timedelta(minutes=10)
    flower = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER
    )  # day 24-25 (mid 24.5), RH 48-52 (mid 50), VPD 1.2-1.4 (mid 1.3)

    # Day VPD mode: Early Flower target_leaf_vpd = 1.2-1.4 (mid 1.3), target_rh = 48-52 (mid 50).
    # At 24.0 °C / 51% RH (leaf 22.5 °C): VPD ~1.21 < 1.3 mid -> latched dehum keeps drying.
    dehum_day_hold = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=51.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert _cmd(dehum_day_hold, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert dehum_day_hold.counters.climate_loop.dehumidifier_latched is True

    # Heat-trap guard immediately overrides and clears dehum latch.
    dehum_heat_clear = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.5,
            rh_pct=51.0,
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    dehum_heat_cmd = _cmd(dehum_heat_clear, ActuatorRole.DEHUMIDIFIER)
    assert dehum_heat_cmd.turn_on is False
    assert dehum_heat_clear.counters.climate_loop.dehumidifier_latched is False

    # Night RH-only mode: target_rh 48-52 (mid 50) -> dehum holds at 51% RH, releases at 50%/49%;
    # humidifier holds at 49% RH, releases at 50%/51%, and clears during pre-dark purge.
    dehum_night_act = (
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
        ),
    )
    dehum_night_hold = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=flower,
            temp_c=19.0,
            rh_pct=51.0,
            actuators=dehum_night_act,
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert _cmd(dehum_night_hold, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert dehum_night_hold.counters.climate_loop.dehumidifier_latched is True

    dehum_night_release = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=flower,
            temp_c=19.0,
            rh_pct=50.0,
            actuators=dehum_night_act,
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert _cmd(dehum_night_release, ActuatorRole.DEHUMIDIFIER).turn_on is False
    assert dehum_night_release.counters.climate_loop.dehumidifier_latched is False

    hum_night_act = (
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=changed),
    )
    hum_night_hold = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=flower,
            temp_c=19.0,
            rh_pct=49.0,
            actuators=hum_night_act,
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert _cmd(hum_night_hold, ActuatorRole.HUMIDIFIER).turn_on is True
    assert hum_night_hold.counters.climate_loop.humidifier_latched is True

    hum_night_release = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=flower,
            temp_c=19.0,
            rh_pct=50.0,
            actuators=hum_night_act,
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert _cmd(hum_night_release, ActuatorRole.HUMIDIFIER).turn_on is False
    assert hum_night_release.counters.climate_loop.humidifier_latched is False

    # Mutual exclusion: latched dehumidifier releases immediately when humidity drops to dry.
    paired_moisture = (
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
        ),
    )
    reverse_to_hum = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=flower,
            temp_c=20.5,
            rh_pct=42.0,
            actuators=paired_moisture,
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    _assert_mutual_exclusion(reverse_to_hum)
    assert _cmd(reverse_to_hum, ActuatorRole.DEHUMIDIFIER).turn_on is False
    assert _cmd(reverse_to_hum, ActuatorRole.HUMIDIFIER).turn_on is True
    assert reverse_to_hum.counters.climate_loop.dehumidifier_latched is False
    assert reverse_to_hum.counters.climate_loop.humidifier_latched is True

    # Day VPD humidifier holds inside band above VPD mid (24.5 °C / 47% -> VPD ~1.37 > 1.30) and
    # clears on pre-dark purge.
    hum_day_hold = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.5,
            rh_pct=47.0,
            actuators=hum_night_act,
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert _cmd(hum_day_hold, ActuatorRole.HUMIDIFIER).turn_on is True
    assert hum_day_hold.counters.climate_loop.humidifier_latched is True

    hum_purge_clear = evaluate_tick(
        make_tick(
            now,
            local_time=time(17, 50),
            targets=flower,
            temp_c=24.5,
            rh_pct=47.0,
            actuators=hum_night_act,
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    hum_purge_cmd = _cmd(hum_purge_clear, ActuatorRole.HUMIDIFIER)
    assert hum_purge_cmd.turn_on is False
    assert hum_purge_cmd.reason_key == "pre_dark_purge"
    assert hum_purge_clear.counters.climate_loop.humidifier_latched is False


def test_day_night_transition_interpolation_feedforward_and_lamp_ema() -> None:
    """Verify smooth 45-min band blend, sunrise/sunset holds, bypasses, and learned lamp EMA."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25, night 20-21
    now = datetime(2026, 6, 15, 6, 15, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 75.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
    )

    # 1) Transition interpolation + feedforward at lights-on +15 min (ramp=20 -> hold=30 min):
    #    interpolated band is ~21.33-22.33 °C; tent 20.5 °C is cold but heater + room heat held.
    sunrise_hold = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=20.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=50.0,
            actuators=acts,
        )
    )
    _assert_mutual_exclusion(sunrise_hold)
    sr_cmds = _cmds_by_role(sunrise_hold)
    assert sr_cmds[ActuatorRole.HEATER].turn_on is False
    assert sr_cmds[ActuatorRole.COOLER].turn_on is False
    assert sunrise_hold.lung_room_demand is not None
    assert sunrise_hold.lung_room_demand.request_heat is False

    # Hard-cold bypass (< night.low - 1.0 = 19.0 °C or day deficit < -3.0 °C): heater engages.
    sunrise_cold_bypass = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=18.5,
            rh_pct=50.0,
            lung_temp_c=18.0,
            lung_rh_pct=50.0,
            actuators=acts,
        )
    )
    _assert_mutual_exclusion(sunrise_cold_bypass)
    assert _cmd(sunrise_cold_bypass, ActuatorRole.HEATER).turn_on is True
    assert sunrise_cold_bypass.lung_room_demand is not None
    assert sunrise_cold_bypass.lung_room_demand.request_heat is True

    # 2) Transition interpolation + feedforward at lights-off +10 min (< 30 min):
    #    interpolated band is ~23.11-24.11 °C; at 23.4 °C tent is in-band (no cooling), while at
    #    25.0 °C (temp_err ~ +0.89 < +2.5) cooler & room cool stay suppressed yet exhaust vents.
    sunset_in_band = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            targets=flower,
            temp_c=23.4,
            rh_pct=50.0,
            lung_temp_c=23.4,
            lung_rh_pct=50.0,
            actuators=acts,
        )
    )
    _assert_mutual_exclusion(sunset_in_band)
    assert _cmd(sunset_in_band, ActuatorRole.COOLER).turn_on is False
    assert sunset_in_band.lung_room_demand is not None
    assert sunset_in_band.lung_room_demand.request_cool is False

    sunset_hold = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            targets=flower,
            temp_c=25.0,
            rh_pct=50.0,
            lung_temp_c=21.0,
            lung_rh_pct=48.0,
            actuators=acts,
        )
    )
    _assert_mutual_exclusion(sunset_hold)
    ss_cmds = _cmds_by_role(sunset_hold)
    assert ss_cmds[ActuatorRole.COOLER].turn_on is False
    assert (ss_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0
    assert sunset_hold.lung_room_demand is not None
    assert sunset_hold.lung_room_demand.request_cool is False

    # Sunset hot bypass (temp_err > +2.5 °C above interpolated high ~24.1 °C -> 27.0 °C): cooler engages.
    sunset_hot_bypass = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
        )
    )
    _assert_mutual_exclusion(sunset_hot_bypass)
    assert _cmd(sunset_hot_bypass, ActuatorRole.COOLER).turn_on is True

    # 3) Lamp EMA: learn lamp_warmup_rise_c via EMA and use it past transition hold (ramp=0 -> hold=10m)
    cfg_zero_ramp = ControllerConfig(sunrise_ramp_minutes=0.0, sunset_ramp_minutes=0.0)
    t_start = datetime(2026, 6, 15, 6, 1, tzinfo=UTC)
    start_tick = evaluate_tick(
        make_tick(
            t_start,
            targets=flower,
            temp_c=20.5,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(last_tick_utc=t_start - timedelta(minutes=2)),
            config=cfg_zero_ramp,
        )
    )
    assert start_tick.counters.lights_on_start_temp_c == pytest.approx(20.5)

    # At +30 min, temp rose +4.0 °C -> first day initializes lamp_warmup_rise_c = 4.0 & clears start
    t_learn = datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    learn_day1 = evaluate_tick(
        make_tick(
            t_learn,
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=acts,
            counters=start_tick.counters,
            config=cfg_zero_ramp,
        )
    )
    assert learn_day1.counters.lamp_warmup_rise_c == pytest.approx(4.0)
    assert learn_day1.counters.lights_on_start_temp_c is None

    # Day 2 EMA update: prev=4.0, observed=2.0 -> 0.7*4.0 + 0.3*2.0 = 3.4
    learn_day2 = evaluate_tick(
        make_tick(
            t_learn,
            targets=flower,
            temp_c=22.5,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                lamp_warmup_rise_c=4.0,
                lights_on_start_temp_c=20.5,
            ),
            config=cfg_zero_ramp,
        )
    )
    assert learn_day2.counters.lamp_warmup_rise_c == pytest.approx(3.4)

    # At +15 min with ramp=0 (past 10 min hold, interpolated low ~21.33 °C): at 21.2 °C
    # (need_heating=True), learned_rise=5.0 projects +3.33 °C (24.53 >= 24.0) -> heater suppressed.
    ema_suppress = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 6, 15, tzinfo=UTC),
            targets=flower,
            temp_c=21.2,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=5.0),
            config=cfg_zero_ramp,
        )
    )
    assert _cmd(ema_suppress, ActuatorRole.HEATER).turn_on is False

    # Same instant and temperature with weak lamp (learned_rise=0.5 -> +0.33 °C < 24.0) -> heats.
    ema_allow = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 6, 15, tzinfo=UTC),
            targets=flower,
            temp_c=21.2,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=0.5),
            config=cfg_zero_ramp,
        )
    )
    ema_heater = _cmd(ema_allow, ActuatorRole.HEATER)
    assert ema_heater.turn_on is True
    assert ema_heater.reason_key == "heating"

    # Edge guards in _update_lamp_warmup_learning: stale start past 35 min cleared, missing temp kept,
    # and thermal shutoff skips updating EMA.
    stale_clear = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 6, 40, tzinfo=UTC),
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=3.0, lights_on_start_temp_c=20.0),
        )
    )
    assert stale_clear.counters.lights_on_start_temp_c is None
    assert stale_clear.counters.lamp_warmup_rise_c == pytest.approx(3.0)

    missing_temp = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 6, 10, tzinfo=UTC),
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=3.0, lights_on_start_temp_c=20.0),
        )
    )
    assert missing_temp.counters.lights_on_start_temp_c == pytest.approx(20.0)

    shutoff_skip = evaluate_tick(
        make_tick(
            t_learn,
            targets=flower,
            temp_c=44.0,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=3.0, lights_on_start_temp_c=20.0),
        )
    )
    assert shutoff_skip.counters.lamp_warmup_rise_c == pytest.approx(3.0)
    assert shutoff_skip.counters.lights_on_start_temp_c is None

    # 4) Closed-loop 24h simulation avoids sunrise heater firing and learns positive lamp warmup
    sim_24h = run_simulation(phase=GrowthPhase.EARLY_FLOWER, hours=24, step_seconds=60)
    assert sim_24h.sunrise_heater_ticks == 0
    assert sim_24h.final_lamp_warmup_rise_c is not None
    assert sim_24h.final_lamp_warmup_rise_c > 0.0


def test_psychrometric_pre_dark_purge_scales_and_skips_dry_or_cold() -> None:
    """Verify pre-dark purge triggers only when predicted night RH exceeds target and never fights heat."""
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24, night 18-20, RH 42-48
    now = datetime(2026, 6, 15, 17, 50, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )

    # 1) Dry tent (23 °C / 32% RH -> ~40.7% RH at 19 °C night midpoint <= 48%): no purge & hum allowed
    dry_pre_dark = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=23.0,
            rh_pct=32.0,
            lung_temp_c=20.0,
            lung_rh_pct=30.0,
            actuators=acts,
        )
    )
    dry_cmds = _cmds_by_role(dry_pre_dark)
    assert dry_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "retain_heat_or_moisture"
    assert dry_cmds[ActuatorRole.HUMIDIFIER].turn_on is True

    # 2) Moderate predicted night RH excess (23 °C / 40% RH -> ~50.8% at 19 °C, +2.8% over 48%):
    #    proportional purge floor strictly between min_exhaust (25%) and 70%
    mod_pre_dark = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=23.0,
            rh_pct=40.0,
            lung_temp_c=20.0,
            lung_rh_pct=30.0,
            actuators=acts,
        )
    )
    mod_cmds = _cmds_by_role(mod_pre_dark)
    mod_exh = mod_cmds[ActuatorRole.EXHAUST_FAN]
    assert mod_exh.reason_key == "pre_dark_purge"
    assert mod_exh.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert 25.0 < (mod_exh.level_pct or 0.0) < 70.0
    assert mod_cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert mod_cmds[ActuatorRole.HUMIDIFIER].reason_key == "pre_dark_purge"

    # 3) Cold tent (20.5 °C < day low 22 °C) skips purge so exhaust never fights the heater
    cold_pre_dark = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=20.5,
            rh_pct=46.0,
            lung_temp_c=18.0,
            lung_rh_pct=35.0,
            actuators=acts,
        )
    )
    cold_cmds = _cmds_by_role(cold_pre_dark)
    assert cold_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "pre_dark_purge"
    assert cold_cmds[ActuatorRole.HEATER].turn_on is True

    # 4) Missing grow metrics in pre-dark window falls back conservatively to full purge
    blind_pre_dark = evaluate_tick(
        make_tick(now, targets=flower, temp_c=23.0, rh_pct=None, actuators=acts)
    )
    blind_cmds = _cmds_by_role(blind_pre_dark)
    blind_exh = blind_cmds[ActuatorRole.EXHAUST_FAN]
    assert blind_exh.reason_key == "pre_dark_purge"
    assert blind_exh.level_pct == pytest.approx(70.0)
    assert blind_cmds[ActuatorRole.HUMIDIFIER].turn_on is False


def test_smart_dehumidifier_heat_trap_and_cooler_as_dehumidifier() -> None:
    """Verify smart heat-trap mitigation (heating, spare exhaust, post-lights-off) & cooler dehum."""
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24, night 18-20, RH 42-48
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts_no_cooler = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )

    # 1) Cool intake with spare exhaust headroom (< 65% cap) mitigates compressor heat -> dehum runs.
    # 23.8 + 1.5 = 25.3 > 24.8; cool but wetter lung AH -> drying_sat
    spare_exh = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=23.8,
            rh_pct=52.0,
            lung_temp_c=20.0,
            lung_rh_pct=62.0,
            actuators=acts_no_cooler,
        )
    )
    assert _cmd(spare_exh, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert spare_exh.climate_conflict != "dehumidifying_heat_trap"

    # 2) Post-lights-off cooldown (< 30 min into dark) allows dehumidifier to knock down RH spike
    post_dark = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            targets=flower,
            temp_c=23.5,
            rh_pct=51.0,
            lung_temp_c=23.5,
            lung_rh_pct=51.0,
            actuators=acts_no_cooler,
        )
    )
    assert _cmd(post_dark, ActuatorRole.DEHUMIDIFIER).turn_on is True

    # 3) Cold tent with narrow custom band where need_heating=True mitigates heat-trap check
    narrow_targets = replace(flower, day_temp_c=RangeBand(24.0, 24.1))
    # 23.6 < 24.0 & 23.6+1.5 > 24.9
    heating_synergy = evaluate_tick(
        make_tick(
            now,
            targets=narrow_targets,
            temp_c=23.6,
            rh_pct=51.0,
            lung_temp_c=23.6,
            lung_rh_pct=51.0,
            actuators=acts_no_cooler,
        )
    )
    assert _cmd(heating_synergy, ActuatorRole.DEHUMIDIFIER).turn_on is True

    # 4) True daytime heat-trap (tent=23.8, lung=23.8 -> no cool vent) WITH tent cooler:
    #    dehumidifier stays blocked, tent cooler steps in as dehumidifier ("active_cooling_dehumidify").
    cooler_dehum = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=23.8,
            rh_pct=52.0,
            lung_temp_c=23.8,
            lung_rh_pct=52.0,
            actuators=(
                *acts_no_cooler,
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    _assert_mutual_exclusion(cooler_dehum)
    cd_cmds = _cmds_by_role(cooler_dehum)
    assert cd_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert cd_cmds[ActuatorRole.DEHUMIDIFIER].reason_key == "dehumidifier_heat_trap_guard"
    assert cd_cmds[ActuatorRole.COOLER].turn_on is True
    assert cd_cmds[ActuatorRole.COOLER].reason_key == "active_cooling_dehumidify"
    assert cooler_dehum.counters.unmet_demand.unmet_dehumidify_hours == 0.0

    # Near band low (< temp_band.low + 0.5 = 22.5 °C), cooler-as-dehum does not over-cool the tent.
    narrow_low_targets = replace(flower, day_temp_c=RangeBand(22.0, 22.1))
    too_cool_for_ac_dehum = evaluate_tick(
        make_tick(
            now,
            targets=narrow_low_targets,
            temp_c=22.05,
            rh_pct=52.0,
            lung_temp_c=22.05,
            lung_rh_pct=52.0,
            actuators=(
                *acts_no_cooler,
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
        )
    )
    _assert_mutual_exclusion(too_cool_for_ac_dehum)
    assert _cmd(too_cool_for_ac_dehum, ActuatorRole.COOLER).turn_on is False


def test_heat_limited_light_dimming_opt_in_ppfd_freeze_and_p1_precedence() -> None:
    """Verify optional P3 heat-limited light dimming, PPFD freeze, DLI awareness, and P1/P0 precedence."""

    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
    )

    # 1) Default OFF (heat_limited_light_max_cut_pct = 0.0): light stays at 100% below 31 °C
    off_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
        )
    )
    assert _cmd(off_res, ActuatorRole.GROW_LIGHT).level_pct == 100.0
    assert off_res.counters.climate_loop.heat_limited_light_cut_pct == 0.0

    # 2) Opt-in 12% cap with PPFD_TARGET mode: ramps cut by 2%/tick up to 12%, freezes PPFD loop
    cfg = ControllerConfig(
        light_intensity_mode=LightIntensityMode.PPFD_TARGET,
        heat_limited_light_max_cut_pct=12.0,
        nominal_ppfd_umol=1000.0,
    )
    counters = PersistentCounters(
        ppfd_target_dim_pct=90.0,
        last_tick_utc=now - timedelta(minutes=1),
    )
    res_step1 = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            ppfd_umol=500.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=counters,
            config=cfg,
        )
    )
    light_s1 = _cmd(res_step1, ActuatorRole.GROW_LIGHT)
    frozen_ppfd = res_step1.counters.ppfd_target_dim_pct
    assert frozen_ppfd is not None
    assert res_step1.counters.climate_loop.heat_limited_light_cut_pct == 2.0
    assert light_s1.level_pct == pytest.approx(frozen_ppfd - 2.0)
    assert light_s1.reason_key == "heat_limited_light_dimming"
    assert light_s1.priority is PriorityTier.P3_AGRONOMIC_TARGET

    # Next tick with active cut freezes ppfd_target_dim_pct despite low measured PPFD (500 umol)
    res_step2 = evaluate_tick(
        make_tick(
            now + timedelta(minutes=1),
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            ppfd_umol=500.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=res_step1.counters,
            config=cfg,
        )
    )
    light_s2 = _cmd(res_step2, ActuatorRole.GROW_LIGHT)
    assert res_step2.counters.ppfd_target_dim_pct == frozen_ppfd
    assert res_step2.counters.climate_loop.heat_limited_light_cut_pct == 4.0
    assert light_s2.level_pct == pytest.approx(frozen_ppfd - 4.0)

    # 3) Deadband hold (0 < temp_err < 0.8 °C) keeps cut steady; in-band (temp_err <= 0) ramps down
    res_hold = evaluate_tick(
        make_tick(
            now + timedelta(minutes=2),
            targets=flower,
            temp_c=25.4,
            rh_pct=50.0,
            lung_temp_c=25.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
    assert res_hold.counters.climate_loop.heat_limited_light_cut_pct == 4.0
    assert _cmd(res_hold, ActuatorRole.GROW_LIGHT).level_pct == pytest.approx(frozen_ppfd - 4.0)

    res_recover = evaluate_tick(
        make_tick(
            now + timedelta(minutes=3),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=res_hold.counters,
            config=cfg,
        )
    )
    assert res_recover.counters.climate_loop.heat_limited_light_cut_pct == 2.0
    assert _cmd(res_recover, ActuatorRole.GROW_LIGHT).level_pct == pytest.approx(frozen_ppfd - 2.0)

    # 4) P1 thermal dimming (> 31 °C) still owns the light and freezes P3 cut
    res_p1 = evaluate_tick(
        make_tick(
            now + timedelta(minutes=4),
            targets=flower,
            temp_c=34.0,
            rh_pct=50.0,
            lung_temp_c=30.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
    light_p1 = _cmd(res_p1, ActuatorRole.GROW_LIGHT)
    assert light_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert light_p1.reason_key == "thermal_light_dimming"
    assert res_p1.counters.climate_loop.heat_limited_light_cut_pct == 4.0

    # 5) Respects min_dim_percent floor and resets on dark period / P0 thermal cutoff
    res_floor = evaluate_tick(
        make_tick(
            now + timedelta(minutes=5),
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                climate_loop=ClimateLoopState(heat_limited_light_cut_pct=10.0)
            ),
            config=ControllerConfig(
                min_dim_percent=15.0,
                max_light_intensity_pct=15.0,
                heat_limited_light_max_cut_pct=12.0,
            ),
        )
    )
    light_fl = _cmd(res_floor, ActuatorRole.GROW_LIGHT)
    assert light_fl.level_pct == 15.0
    assert light_fl.reason_key != "heat_limited_light_dimming"

    res_dark = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 22, 0, tzinfo=UTC),
            targets=flower,
            temp_c=22.0,
            rh_pct=50.0,
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
    assert _cmd(res_dark, ActuatorRole.GROW_LIGHT).turn_on is False
    assert res_dark.counters.climate_loop.heat_limited_light_cut_pct == 0.0


def test_circulation_heat_boost_and_drying_lock() -> None:
    """Verify canopy circulation boosts on heat spikes while keeping Drying anti-case-hardening lock."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    now = datetime(2026, 6, 15, 23, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
        ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
    )
    quiet_cfg = ControllerConfig(
        quiet_hours_enabled=True,
        quiet_hours_start=time(22, 0),
        quiet_hours_end=time(7, 0),
        quiet_max_circulation_pct=40.0,
        max_circulation_pct=80.0,
    )

    # 1) P3 exhausted cooling authority boosts circulation to quiet cap (40%)
    p3_heat = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.5,
            rh_pct=45.0,
            lung_temp_c=27.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=quiet_cfg,
        )
    )
    circ_p3 = _cmd(p3_heat, ActuatorRole.CIRCULATION_FAN)
    assert circ_p3.level_pct == 40.0
    assert circ_p3.reason_key == "heat_spike_canopy_boost"
    assert circ_p3.priority is PriorityTier.P3_AGRONOMIC_TARGET

    # 2) P1 high_temp_override (> 31 °C) lifts quiet cap to full max_circulation_pct (80%)
    p1_heat = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=33.0,
            rh_pct=45.0,
            lung_temp_c=28.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=quiet_cfg,
        )
    )
    circ_p1 = _cmd(p1_heat, ActuatorRole.CIRCULATION_FAN)
    assert circ_p1.level_pct == 80.0
    assert circ_p1.reason_key == "heat_spike_canopy_boost"
    assert circ_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Drying keeps gentle anti-case-hardening lock even during a warm spike
    dry_heat = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=drying,
            temp_c=25.0,
            rh_pct=55.0,
            lung_temp_c=24.5,
            lung_rh_pct=55.0,
            actuators=acts,
        )
    )
    circ_dry = _cmd(dry_heat, ActuatorRole.CIRCULATION_FAN)
    assert circ_dry.reason_key == "drying_gentle_anti_case_hardening"
    assert circ_dry.level_pct == 25.0


def test_warm_lung_room_passive_heating_and_heater_staging() -> None:
    """Verify warm Lung-Room intake passively heats a cold tent and stages the tent heater."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # night 20-21 °C
    now = datetime(2026, 6, 15, 22, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )

    # 1) Tent 19.0 °C (err -1.0 °C), warm room 22.5 °C (>= 20.0 + 0.5): passive exhaust heats &
    #    defers tent heater, reporting HEATING (passive_exhaust_heating) with 0 unmet heating.
    passive_warm = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=19.0,
            rh_pct=48.0,
            lung_temp_c=22.5,
            lung_rh_pct=42.0,
            actuators=acts,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    pw_cmds = _cmds_by_role(passive_warm)
    assert pw_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "passive_exhaust_heating"
    assert (pw_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0
    assert pw_cmds[ActuatorRole.HEATER].turn_on is False
    assert passive_warm.status is ControllerStatus.HEATING
    assert passive_warm.reason_key == "passive_exhaust_heating"
    assert passive_warm.counters.unmet_demand.unmet_heating_hours == 0.0

    # 2) Larger deficit (-2.0 °C <= -1.5 °C) engages tent heater alongside passive exhaust heating
    deep_cold = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=18.0,
            rh_pct=48.0,
            lung_temp_c=22.5,
            lung_rh_pct=42.0,
            actuators=acts,
        )
    )
    dc_cmds = _cmds_by_role(deep_cold)
    assert dc_cmds[ActuatorRole.HEATER].turn_on is True
    assert dc_cmds[ActuatorRole.HEATER].reason_key == "heating"
    assert dc_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "passive_exhaust_heating"
    assert (dc_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0

    # 3) Warm WET room while tent already needs drying (58% RH > 55%): do NOT pull wet air in
    warm_wet = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=19.0,
            rh_pct=58.0,
            lung_temp_c=22.5,
            lung_rh_pct=65.0,
            actuators=acts,
        )
    )
    ww_cmds = _cmds_by_role(warm_wet)
    assert ww_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "passive_exhaust_heating"
    assert ww_cmds[ActuatorRole.HEATER].turn_on is True


def test_in_band_vpd_temperature_headroom_shift() -> None:
    """Verify mild in-band VPD deviations steer temperature headroom before moving moisture."""
    late_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER
    )  # day 22-24 °C, VPD 1.3-1.6, RH 42-48
    early_veg = resolve_effective_targets(
        GrowthPhase.EARLY_VEG
    )  # day 24.5-25.5 °C, VPD 0.8-1.0, RH 60-65
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
    )

    # 1) Low VPD in cooler part of band (22.1 °C, 47.5% RH <= 48% -> Leaf VPD ~1.16 kPa, err -0.14):
    #    exhaust holds low, dehumidifier deferred, heater warms gently inside band.
    low_vpd = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            temp_c=22.1,
            rh_pct=47.5,
            lung_temp_c=20.0,
            lung_rh_pct=42.0,
            actuators=acts,
        )
    )
    _assert_mutual_exclusion(low_vpd)
    lv_cmds = _cmds_by_role(low_vpd)
    assert lv_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "retain_heat_or_moisture"
    assert lv_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert lv_cmds[ActuatorRole.HEATER].turn_on is True
    assert lv_cmds[ActuatorRole.HEATER].reason_key == "vpd_thermal_headroom_heating"

    # 2) High VPD in warmer part of band (25.4 °C, 60.0% RH >= 60% -> Leaf VPD ~1.02 kPa, err +0.02)
    #    with cool moist intake (21 °C, 75% RH): exhaust gently cools & humidifier deferred.
    high_vpd = evaluate_tick(
        make_tick(
            now,
            targets=early_veg,
            temp_c=25.4,
            rh_pct=60.0,
            lung_temp_c=21.0,
            lung_rh_pct=75.0,
            actuators=acts,
        )
    )
    _assert_mutual_exclusion(high_vpd)
    hv_cmds = _cmds_by_role(high_vpd)
    assert hv_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "vpd_thermal_headroom_cooling"
    assert (hv_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0
    assert hv_cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert hv_cmds[ActuatorRole.HEATER].turn_on is False


def test_default_sunrise_ramp_uses_learned_lamp_warmup_horizon() -> None:
    """Default 20-min sunrise ramp projects learned lamp_warmup_rise_c across the 30-45 min window."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C, night 20-21 °C
    now = datetime(2026, 6, 15, 6, 32, tzinfo=UTC)  # +32 min past 06:00 lights-on
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )
    default_cfg = ControllerConfig()  # sunrise_ramp_minutes=20.0 -> initial hold=30.0 min

    # At +32 min, interpolated band low is ~22.84 °C so 22.75 °C requires heating (temp_err < 0).
    # Strong learned lamp warmup (4.5 °C) projects +1.30 °C -> 24.05 >= day.low (24.0) -> suppressed.
    strong_lamp = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=22.75,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=4.5),
            config=default_cfg,
        )
    )
    assert _cmd(strong_lamp, ActuatorRole.HEATER).turn_on is False

    # Same instant and temperature with weak learned lamp warmup (0.5 °C -> +0.14 °C) -> heats.
    weak_lamp = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=22.75,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=0.5),
            config=default_cfg,
        )
    )
    weak_heater = _cmd(weak_lamp, ActuatorRole.HEATER)
    assert weak_heater.turn_on is True
    assert weak_heater.reason_key == "heating"


def test_vpd_headroom_drying_no_deadlock_and_heater_hysteresis() -> None:
    """DRYING without heat source never deadlocks drying; VPD headroom heater uses release hysteresis."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) DRYING (18-20 °C, RH 55-60%, VPD 0.75-1.05, lock_light_off=True) without a heater or warm
    #    intake must never defer passive drying to VPD headroom warming (leaf 16.8 °C -> VPD < 0.75).
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    drying_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )
    res_dry = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.1, 59.5, leaf_temperature_c=16.8),
            lung_temp_c=17.5,
            lung_rh_pct=40.0,
            actuators=drying_acts,
        )
    )
    dry_cmds = _cmds_by_role(res_dry)
    assert dry_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "retain_heat_or_moisture"
    assert (dry_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0

    # 2) VPD headroom heater engages below high - 0.35 (23.65 °C), stays OFF unlatched at 23.80 °C,
    #    holds ON at 23.80 °C while heater_latched=True, and releases OFF at high - 0.15 (23.85 °C).
    late_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER
    )  # day 22-24 °C, RH 42-48, VPD 1.3-1.6
    heat_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, True),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )
    unlatched_engage = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.60, 47.8, leaf_temperature_c=22.0),
            lung_temp_c=20.0,
            lung_rh_pct=42.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=False)),
        )
    )
    engage_heater = _cmd(unlatched_engage, ActuatorRole.HEATER)
    assert engage_heater.turn_on is True
    assert engage_heater.reason_key == "vpd_thermal_headroom_heating"
    assert unlatched_engage.counters.climate_loop.heater_latched is True

    # 23.80 °C / 47.8% RH with leaf_temp 22.0 °C -> VPD ~1.22 < 1.30 (vpd_err < 0)
    unlatched_mid = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.80, 47.8, leaf_temperature_c=22.0),
            lung_temp_c=20.0,
            lung_rh_pct=42.0,
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=False)),
        )
    )
    assert _cmd(unlatched_mid, ActuatorRole.HEATER).turn_on is False

    latched_hold = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.80, 47.8, leaf_temperature_c=22.0),
            lung_temp_c=20.0,
            lung_rh_pct=42.0,
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=True)),
        )
    )
    latched_heater = _cmd(latched_hold, ActuatorRole.HEATER)
    assert latched_heater.turn_on is True
    assert latched_heater.reason_key == "vpd_thermal_headroom_heating"
    assert latched_hold.counters.climate_loop.heater_latched is True

    latched_release = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.85, 47.8, leaf_temperature_c=22.0),
            lung_temp_c=20.0,
            lung_rh_pct=42.0,
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=True)),
        )
    )
    assert _cmd(latched_release, ActuatorRole.HEATER).turn_on is False
    assert latched_release.counters.climate_loop.heater_latched is False


def test_heat_limited_light_cut_dt_scaling_and_tending_inspection_freeze() -> None:
    """P3 heat-limited light cut scales with dt_seconds and freezes across tending and inspection."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
    )
    cfg = ControllerConfig(heat_limited_light_max_cut_pct=15.0)

    # Fast 3s event tick scales 2%/30s step proportionally -> +0.2% instead of +2.0%
    fast_tick = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=3),
                climate_loop=ClimateLoopState(heat_limited_light_cut_pct=4.0),
            ),
            config=cfg,
        )
    )
    assert fast_tick.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(4.2)

    # Zero-dt tick does not step
    zero_dt = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now, climate_loop=ClimateLoopState(heat_limited_light_cut_pct=4.2)
            ),
            config=cfg,
        )
    )
    assert zero_dt.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(4.2)

    # Inspection light dim freezes heat_limited_light_cut_pct instead of resetting to 0.0
    insp_res = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now, climate_loop=ClimateLoopState(heat_limited_light_cut_pct=8.0)
            ),
            config=cfg,
            inspection_light_until=now + timedelta(minutes=10),
        )
    )
    assert insp_res.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(8.0)

    # Maintenance tending pause freezes heat_limited_light_cut_pct, lung_cool_setpoint_offset_c,
    # and lung_cool_no_benefit instead of wiping them to defaults.
    tending_res = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now,
                saturation_active_seconds=(("room_assist:cooler", 900.0), ("cooler", 600.0)),
                climate_loop=ClimateLoopState(
                    heat_limited_light_cut_pct=8.0,
                    lung_cool_setpoint_offset_c=2.5,
                    lung_cool_no_benefit=True,
                ),
            ),
            config=cfg,
            maintenance_pause_until=now + timedelta(minutes=15),
        )
    )
    assert tending_res.status is ControllerStatus.PAUSED_MAINTENANCE
    assert tending_res.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(8.0)
    assert tending_res.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(2.5)
    assert tending_res.counters.climate_loop.lung_cool_no_benefit is True
    assert dict(tending_res.counters.saturation_active_seconds) == {"room_assist:cooler": 900.0}


def test_exhaust_saturation_hysteresis_decay_and_pre_dark_purge_cold_margin() -> None:
    """Exhaust saturation holds in [90%, 95%) and decays linearly below 90%; pre-dark purge uses 0.3 °C margin."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 95.0),)

    # 1) Exhaust desired ~92% (between 90% and 95% of 100% cap): temp_err=0.5 -> P=8, min=25, I*2=59 -> 92%
    #    Saturation timer must HOLD at 180.0 s (and stay saturated) instead of resetting to 0.0!
    hold_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=25.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(
                    pi_integral_error=29.0, exhaust_saturated_seconds=180.0
                ),
            ),
        )
    )
    hold_exh = _cmd(hold_res, ActuatorRole.EXHAUST_FAN)
    assert 90.0 <= (hold_exh.level_pct or 0.0) < 95.0
    assert hold_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(180.0)
    assert hold_res.lung_room_demand is not None
    assert hold_res.lung_room_demand.request_cool is True

    # Below 90% cap (~60%): decays linearly by dt_seconds (180 - 30 = 150 s)
    decay_res = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=flower,
            temp_c=25.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now,
                climate_loop=ClimateLoopState(
                    pi_integral_error=10.0, exhaust_saturated_seconds=180.0
                ),
            ),
        )
    )
    decay_exh = _cmd(decay_res, ActuatorRole.EXHAUST_FAN)
    assert (decay_exh.level_pct or 0.0) < 90.0
    assert decay_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(150.0)

    # 2) Pre-dark purge cold hysteresis: Late Flower day_temp_c.low = 22.0 °C.
    #    At 21.8 °C (within 0.3 °C margin), purge remains active; at 21.6 °C (< 21.7 °C), purge aborts.
    late = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    purge_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )
    within_margin = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 17, 50, tzinfo=UTC),
            targets=late,
            temp_c=21.8,
            rh_pct=45.0,
            lung_temp_c=19.0,
            lung_rh_pct=35.0,
            actuators=purge_acts,
        )
    )
    wm_cmds = _cmds_by_role(within_margin)
    assert wm_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "pre_dark_purge"
    assert wm_cmds[ActuatorRole.HEATER].turn_on is False

    below_margin = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 17, 50, tzinfo=UTC),
            targets=late,
            temp_c=21.6,
            rh_pct=45.0,
            lung_temp_c=19.0,
            lung_rh_pct=35.0,
            actuators=purge_acts,
        )
    )
    bm_cmds = _cmds_by_role(below_margin)
    assert bm_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "pre_dark_purge"
    assert bm_cmds[ActuatorRole.HEATER].turn_on is True


def test_pre_dark_temp_only_purge_and_vpd_headroom_moisture_guards() -> None:
    """Verify temp_only/temp_vpd pre-dark ceilings and VPD headroom guards on pre-dark or high RH."""
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
    )

    # 1) Manual TEMP_ONLY pre-dark purge uses effective_max_rh_pct (52% in Late Flower).
    late_base = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    temp_only = resolve_manual_targets(
        late_base,
        target_mode=ManualTargetMode.TEMP_ONLY,
        target_temp_c=23.5,
        night_temp_drop_c=4.0,
    )
    pre_dark_t = datetime(2026, 6, 15, 17, 50, tzinfo=UTC)
    purge_hit = evaluate_tick(
        make_tick(
            pre_dark_t,
            operating_mode=OperatingMode.MANUAL,
            targets=temp_only,
            temp_c=23.5,
            rh_pct=44.0,
            lung_temp_c=19.0,
            lung_rh_pct=35.0,
            actuators=acts,
        )
    )
    assert _cmd(purge_hit, ActuatorRole.EXHAUST_FAN).reason_key == "pre_dark_purge"
    purge_skip = evaluate_tick(
        make_tick(
            pre_dark_t,
            operating_mode=OperatingMode.MANUAL,
            targets=temp_only,
            temp_c=23.5,
            rh_pct=35.0,
            lung_temp_c=19.0,
            lung_rh_pct=35.0,
            actuators=acts,
        )
    )
    assert _cmd(purge_skip, ActuatorRole.EXHAUST_FAN).reason_key != "pre_dark_purge"

    # 1b) Manual TEMP_VPD (control_rh=False, vpd_control_24h=True) derives pre-dark ceiling from
    #     target_leaf_vpd_kpa.low at night midpoint temperature (19.5 °C, VPD >= 1.25 -> RH <= ~45%).
    temp_vpd = resolve_manual_targets(
        late_base,
        target_mode=ManualTargetMode.TEMP_VPD,
        target_temp_c=23.5,
        night_temp_drop_c=4.0,
        target_vpd_kpa=1.35,
    )
    vpd_purge_hit = evaluate_tick(
        make_tick(
            pre_dark_t,
            operating_mode=OperatingMode.MANUAL,
            targets=temp_vpd,
            temp_c=23.5,
            rh_pct=42.0,
            lung_temp_c=19.0,
            lung_rh_pct=30.0,
            actuators=acts,
        )
    )
    assert _cmd(vpd_purge_hit, ActuatorRole.EXHAUST_FAN).reason_key == "pre_dark_purge"
    assert _cmd(vpd_purge_hit, ActuatorRole.HUMIDIFIER).turn_on is False

    vpd_purge_skip = evaluate_tick(
        make_tick(
            pre_dark_t,
            operating_mode=OperatingMode.MANUAL,
            targets=temp_vpd,
            temp_c=23.5,
            rh_pct=30.0,
            lung_temp_c=19.0,
            lung_rh_pct=30.0,
            actuators=acts,
        )
    )
    assert _cmd(vpd_purge_skip, ActuatorRole.EXHAUST_FAN).reason_key != "pre_dark_purge"

    # 2) Pre-dark night-RH risk blocks VPD headroom even when intake cannot dry (can_vent_dry=False).
    #    Early Veg lights_on=06:00, 18h -> lights-off 00:00 -> 23:50 is in pre-dark window.
    early_veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    pre_dark_cool_blocked = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 23, 50, tzinfo=UTC),
            targets=early_veg,
            temp_c=25.4,
            rh_pct=60.5,
            lung_temp_c=22.0,
            lung_rh_pct=80.0,
            actuators=acts,
        )
    )
    exh_cool_blocked = _cmd(pre_dark_cool_blocked, ActuatorRole.EXHAUST_FAN)
    assert exh_cool_blocked.reason_key != "vpd_thermal_headroom_cooling"
    assert exh_cool_blocked.level_pct == pytest.approx(25.0)

    # Low VPD right before lights-off with wetter intake must engage dehumidifier rather than
    # firing the tent heater for VPD headroom warming.
    pre_dark_warm_blocked = evaluate_tick(
        make_tick(
            pre_dark_t,
            targets=late_base,
            temp_c=22.1,
            rh_pct=47.5,
            lung_temp_c=20.0,
            lung_rh_pct=65.0,
            actuators=acts,
        )
    )
    _assert_mutual_exclusion(pre_dark_warm_blocked)
    wb_cmds = _cmds_by_role(pre_dark_warm_blocked)
    assert wb_cmds[ActuatorRole.HEATER].turn_on is False
    assert wb_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True

    # 3) High RH above target_rh.high with warm IR leaf temp (high VPD + need_drying) must never
    #    engage vpd_thermal_headroom_cooling and pull wetter intake air into the tent.
    high_rh_warm_leaf = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            targets=early_veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.4, 66.0, leaf_temperature_c=27.0),
            lung_temp_c=23.0,
            lung_rh_pct=85.0,
            actuators=acts,
        )
    )
    hr_exh = _cmd(high_rh_warm_leaf, ActuatorRole.EXHAUST_FAN)
    assert hr_exh.reason_key != "vpd_thermal_headroom_cooling"
    assert hr_exh.level_pct == pytest.approx(25.0)


def test_climate_needs_non_finite_telemetry_and_mold_guards() -> None:
    """Verify non-finite telemetry/config fail closed without corrupting PI, mold, or headroom."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Non-finite lung_room temperature marks lung_temp_unknown=True and freezes PI integral.
    nan_lung = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, math.nan, 50.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(pi_integral_error=4.0),
            ),
        )
    )
    assert nan_lung.counters.climate_loop.pi_integral_error == pytest.approx(4.0)

    # 2) Cold mold_temperature_c triggers P1 condensation without RH ceiling breach; -inf is ignored.
    seedling_dome = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    cold_lower_cond = evaluate_tick(
        make_tick(
            now,
            targets=seedling_dome,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.5,
                relative_humidity_pct=70.0,
                leaf_temperature_c=21.5,
                mold_temperature_c=19.0,
                mold_relative_humidity_pct=74.0,
            ),
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    cond_exh = _cmd(cold_lower_cond, ActuatorRole.EXHAUST_FAN)
    assert cond_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert cond_exh.reason_key == "mold_guard_purge"

    inf_mold_temp = evaluate_tick(
        make_tick(
            now,
            targets=seedling_dome,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.5,
                relative_humidity_pct=70.0,
                leaf_temperature_c=21.5,
                mold_temperature_c=-math.inf,
                mold_relative_humidity_pct=70.0,
            ),
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    assert _cmd(inf_mold_temp, ActuatorRole.EXHAUST_FAN).reason_key != "mold_guard_purge"

    # 2b) Late-flower canopy dew-point condensation emits the P1 botrytis_mold_ceiling safety event.
    late_cond = evaluate_tick(
        make_tick(
            now,
            targets=resolve_effective_targets(GrowthPhase.LATE_FLOWER),
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=22.0,
                relative_humidity_pct=88.0,
                leaf_temperature_c=20.0,
            ),
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    assert any(
        ev.code == "botrytis_mold_ceiling"
        and ev.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
        and ev.message_key == "high_humidity_or_dew_point_mold_guard"
        for ev in late_cond.safety_events
    )
    assert _cmd(late_cond, ActuatorRole.EXHAUST_FAN).reason_key == "mold_guard_purge"

    # 3) Direct non-finite guards on transition feedforward, pre-dark purge, VPD headroom, & share.
    snap_sunrise = make_tick(
        datetime(2026, 6, 15, 6, 15, tzinfo=UTC),
        targets=flower,
        temp_c=21.5,
        rh_pct=50.0,
        config=ControllerConfig(sunrise_ramp_minutes=math.inf),
        counters=PersistentCounters(lamp_warmup_rise_c=math.inf),
    )
    ctx_sunrise = _build_tick_context(snap_sunrise, growbox_id="gb")
    assert transition_feedforward_suppression(
        ctx_sunrise, t_tent=math.nan, temp_err=-1.0, high_temp_override=False
    ) == (False, False)
    assert transition_feedforward_suppression(
        ctx_sunrise, t_tent=21.5, temp_err=math.nan, high_temp_override=False
    ) == (False, False)
    # Non-finite sunrise_ramp_minutes falls back to 0.0 -> hold=10 min; at +15 min with inf
    # learned_rise ignored, heater is NOT permanently suppressed.
    assert transition_feedforward_suppression(
        ctx_sunrise, t_tent=21.5, temp_err=-1.0, high_temp_override=False
    ) == (False, False)

    snap_purge = make_tick(
        datetime(2026, 6, 15, 17, 50, tzinfo=UTC),
        targets=flower,
        temp_c=24.5,
        rh_pct=50.0,
    )
    ctx_purge = _build_tick_context(snap_purge, growbox_id="gb")
    assert ctx_purge.grow_metrics is not None
    bad_metrics_ctx = replace(
        ctx_purge, grow_metrics=replace(ctx_purge.grow_metrics, air_temp_c=math.nan)
    )
    assert evaluate_pre_dark_purge_need(bad_metrics_ctx, can_vent_dry=True, t_tent=-math.inf) == (
        True,
        True,
        PRE_DARK_PURGE_FULL_RH_EXCESS_PCT,
    )

    band = RangeBand(22.0, 24.0)
    assert evaluate_vpd_temp_headroom(
        vpd_active=True,
        t_tent=math.inf,
        rh_tent=45.0,
        temp_band=band,
        temp_err=0.0,
        vpd_err=0.2,
        target_rh_low=40.0,
        target_rh_high=50.0,
        can_vent_cool=True,
        intake_worsens_dryness=False,
        has_heat_source=True,
        heater_headroom_latched=False,
        blocked=False,
    ) == (False, False, 0.0)
    assert evaluate_vpd_temp_headroom(
        vpd_active=True,
        t_tent=23.5,
        rh_tent=52.0,
        temp_band=band,
        temp_err=0.0,
        vpd_err=0.2,
        target_rh_low=40.0,
        target_rh_high=50.0,
        can_vent_cool=True,
        intake_worsens_dryness=False,
        has_heat_source=True,
        heater_headroom_latched=False,
        blocked=False,
    ) == (False, False, 0.0)
    assert _urgency_share(0.0, 0.0) is None
    assert _urgency_share(math.nan, 1.0) is None
    assert _urgency_share(math.inf, 1.0) is None
    assert _urgency_share(1.0, 3.0) == pytest.approx(0.25)


def test_heat_limited_light_dimming_sanitizes_non_finite_and_negative_inputs() -> None:
    """Non-finite/negative max_cut, prev_cut, dt, temp_err, cut_pct, and min_dim fail safely."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
    )

    # 1) NaN / +Inf / negative heat_limited_light_max_cut_pct must fail closed to 0.0 (disabled).
    for bad_max_cut in (math.nan, math.inf, -5.0):
        res = evaluate_tick(
            make_tick(
                now,
                targets=flower,
                temp_c=27.5,
                rh_pct=50.0,
                lung_temp_c=27.0,
                lung_rh_pct=50.0,
                actuators=acts,
                config=ControllerConfig(heat_limited_light_max_cut_pct=bad_max_cut),
            )
        )
        assert res.counters.climate_loop.heat_limited_light_cut_pct == 0.0
        assert _cmd(res, ActuatorRole.GROW_LIGHT).level_pct == 100.0

    # 2) Corrupted NaN/+Inf persisted heat_limited_light_cut_pct resets to 0.0 instead of max_cut.
    for bad_prev in (math.nan, math.inf, -3.0):
        res_prev = evaluate_tick(
            make_tick(
                now,
                targets=flower,
                temp_c=27.5,
                rh_pct=50.0,
                lung_temp_c=27.0,
                lung_rh_pct=50.0,
                actuators=acts,
                counters=PersistentCounters(
                    last_tick_utc=now - timedelta(seconds=30),
                    climate_loop=ClimateLoopState(heat_limited_light_cut_pct=bad_prev),
                ),
                config=ControllerConfig(heat_limited_light_max_cut_pct=12.0),
            )
        )
        assert res_prev.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(2.0)

    # 3) Non-finite/negative dt_seconds and non-finite temp_err hold prev_cut without stepping.
    snap = make_tick(
        now,
        targets=flower,
        temp_c=27.5,
        rh_pct=50.0,
        lung_temp_c=27.0,
        lung_rh_pct=50.0,
        actuators=acts,
        counters=PersistentCounters(
            last_tick_utc=now - timedelta(seconds=30),
            climate_loop=ClimateLoopState(heat_limited_light_cut_pct=6.0),
        ),
        config=ControllerConfig(heat_limited_light_max_cut_pct=12.0, min_dim_percent=math.nan),
    )
    ctx = _build_tick_context(snap, growbox_id="gb")
    needs = evaluate_climate_needs(ctx, has_exhaust=True, has_heater=False, safety_events=[])
    for bad_dt in (math.nan, math.inf, -10.0):
        cut = compute_heat_limited_light_cut(
            replace(ctx, dt_seconds=bad_dt),
            needs,
            cooling_authority_used_up=True,
        )
        assert cut == pytest.approx(6.0)
    assert compute_heat_limited_light_cut(
        ctx,
        replace(needs, temp_err=math.nan),
        cooling_authority_used_up=True,
    ) == pytest.approx(6.0)

    # 4) apply_heat_limited_light_dimming rejects NaN/Inf/negative cuts, caps at 20%, & keeps floor.
    base_light = ActuatorCommand(
        actuator_id="light.led",
        role=ActuatorRole.GROW_LIGHT,
        turn_on=True,
        level_pct=100.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="photoperiod_day",
    )
    for bad_cut in (math.nan, math.inf, -4.0, 0.0):
        cmds = [base_light]
        assert apply_heat_limited_light_dimming(cmds, ctx, bad_cut) == pytest.approx(100.0)
        assert cmds[0].level_pct == pytest.approx(100.0)
        assert cmds[0].reason_key == "photoperiod_day"

    # Excessive cut caps at MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT (20.0%)
    cmds_cap = [base_light]
    assert apply_heat_limited_light_dimming(cmds_cap, ctx, 50.0) == pytest.approx(80.0)
    assert cmds_cap[0].level_pct == pytest.approx(80.0)
    assert cmds_cap[0].reason_key == "heat_limited_light_dimming"

    # Non-finite min_dim_percent falls back to DEFAULT_MIN_DIM_PERCENT (10.0%), not 1.0%
    low_ctx = replace(ctx, light_decision=replace(ctx.light_decision, level_pct=15.0))
    cmds_floor = [replace(base_light, level_pct=15.0)]
    assert apply_heat_limited_light_dimming(cmds_floor, low_ctx, 12.0) == pytest.approx(10.0)


def test_appliance_staging_deadlocks_vpd_headroom_and_cooler_dehum_coordination() -> None:
    """Verify cold+dry heater staging, VPD headroom stability, and cooler-dehum staging."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # night 20-21 °C, RH 48-52%
    late = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER
    )  # day 22-24 °C, RH 42-48%, VPD 1.3-1.6
    now = datetime(2026, 6, 15, 22, 0, tzinfo=UTC)

    # 1) Cold + dry tent with warm Lung Room: exhaust holds low ("retain_heat_or_moisture") to
    #    preserve moisture, so passive_heat_defers_heater MUST NOT deadlock the tent heater!
    cold_dry = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=19.0,
            rh_pct=35.0,
            lung_temp_c=22.5,
            lung_rh_pct=40.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
            ),
        )
    )
    _assert_mutual_exclusion(cold_dry)
    cd_cmds = _cmds_by_role(cold_dry)
    assert cd_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "retain_heat_or_moisture"
    assert cd_cmds[ActuatorRole.HEATER].turn_on is True

    # 2) In-band warm + mild low VPD (23.4 °C / 47.8% RH): cooler_for_dehum must NOT engage and
    #    override vpd_headroom_warm when VPD headroom is intentionally warming the tent.
    day_now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    vpd_warm_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )
    vpd_warm = evaluate_tick(
        make_tick(
            day_now,
            targets=late,
            temp_c=23.4,
            rh_pct=47.8,
            lung_temp_c=23.4,
            lung_rh_pct=48.0,
            actuators=vpd_warm_acts,
        )
    )
    _assert_mutual_exclusion(vpd_warm)
    vw_cmds = _cmds_by_role(vpd_warm)
    assert vw_cmds[ActuatorRole.COOLER].turn_on is False
    assert vw_cmds[ActuatorRole.HEATER].turn_on is True
    assert vw_cmds[ActuatorRole.HEATER].reason_key == "vpd_thermal_headroom_heating"
    assert vw_cmds[ActuatorRole.HEATER].level_pct == pytest.approx(23.9)

    # 3) Latched VPD headroom heater below temp_mid (22.3 < 23.0) keeps vpd_thermal_headroom_heating
    #    and 23.9 °C setpoint stably across ticks instead of oscillating back to midpoint (23.0 °C).
    vpd_warm_latched = evaluate_tick(
        make_tick(
            day_now + timedelta(seconds=30),
            targets=late,
            temp_c=22.3,
            rh_pct=47.5,
            lung_temp_c=20.0,
            lung_rh_pct=42.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, True),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=True)),
        )
    )
    vwl_heater = _cmd(vpd_warm_latched, ActuatorRole.HEATER)
    assert vwl_heater.turn_on is True
    assert vwl_heater.reason_key == "vpd_thermal_headroom_heating"
    assert vwl_heater.level_pct == pytest.approx(23.9)

    # 4) Same-temp dry Lung Room handling mild drying passively (< 75% exhaust): cooler_for_dehum
    #    waits for passive exhaust staging instead of engaging active AC immediately.
    passive_dry = evaluate_tick(
        make_tick(
            day_now,
            targets=late,
            temp_c=23.8,
            rh_pct=50.0,
            lung_temp_c=23.8,
            lung_rh_pct=30.0,
            actuators=vpd_warm_acts,
        )
    )
    _assert_mutual_exclusion(passive_dry)
    pd_cmds = _cmds_by_role(passive_dry)
    assert pd_cmds[ActuatorRole.COOLER].turn_on is False
    assert (pd_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0


def test_appliance_p0_p1_thermal_guards_cold_latch_and_exclusion_accuracy() -> None:
    """Verify P0/P1 emergency cutoffs, cold-tent dehum latch release, and exclusion tracking."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    recent = now - timedelta(seconds=30)
    late = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24 °C, RH 42-48%

    # 1) P1 high_temp_override (stratified canopy 32.0 °C, fused t_tent 23.0 °C, mold_risk=False):
    #    dehumidifier is heat-blocked and elevated to P1 OFF, bypassing min_on_cycle_guard.
    strat_p1 = evaluate_tick(
        make_tick(
            now,
            targets=late,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=23.0,
                relative_humidity_pct=50.0,
                thermal_temperature_c=32.0,
            ),
            lung_temp_c=20.0,
            lung_rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=recent
                ),
            ),
        )
    )
    strat_dehum = _cmd(strat_p1, ActuatorRole.DEHUMIDIFIER)
    assert strat_dehum.turn_on is False
    assert strat_dehum.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert strat_dehum.reason_key == "dehumidifier_heat_trap_guard"

    # 2) Post-lights-off overheating (18:10, 27.5 °C -> temp_err > 2.5 °C): dehumidifier heat is
    #    NOT mitigated during sunset overheat so it stays blocked while cooler runs.
    sunset_hot = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            targets=late,
            temp_c=27.5,
            rh_pct=50.0,
            lung_temp_c=27.5,
            lung_rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
        )
    )
    _assert_mutual_exclusion(sunset_hot)
    sh_cmds = _cmds_by_role(sunset_hot)
    assert sh_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert sh_cmds[ActuatorRole.DEHUMIDIFIER].reason_key == "dehumidifier_heat_trap_guard"
    assert sh_cmds[ActuatorRole.COOLER].turn_on is True

    # 3) P0 thermal shutoff (44 °C, mold_risk=False) elevates humidifier OFF to P0 (bypasses min-on).
    p0_hum = evaluate_tick(
        make_tick(
            now,
            targets=late,
            temp_c=44.0,
            rh_pct=30.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot(
                    "hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=recent
                ),
            ),
        )
    )
    p0_hum_cmd = _cmd(p0_hum, ActuatorRole.HUMIDIFIER)
    assert p0_hum_cmd.turn_on is False
    assert p0_hum_cmd.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # 4) Cold tent with latched dehumidifier: releases when RH <= midpoint (44% <= 45%) instead of
    #    stripping moisture on cold-skewed Leaf VPD, while holding when genuinely wet (46.5% > 45%).
    cold_dry_latch = evaluate_tick(
        make_tick(
            now,
            targets=late,
            temp_c=20.0,
            rh_pct=44.0,
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent",
                    ActuatorRole.DEHUMIDIFIER,
                    True,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert cold_dry_latch.counters.climate_loop.dehumidifier_latched is False
    assert _cmd(cold_dry_latch, ActuatorRole.DEHUMIDIFIER).turn_on is False

    cold_wet_latch = evaluate_tick(
        make_tick(
            now,
            targets=late,
            temp_c=20.0,
            rh_pct=46.5,
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent",
                    ActuatorRole.DEHUMIDIFIER,
                    True,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert _cmd(cold_wet_latch, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert cold_wet_latch.counters.climate_loop.dehumidifier_latched is True

    # 5) VPD_ONLY P1 ceiling hysteresis: holds latched dehumidifier above ceiling - 3% (67% > 65%)
    #    even when Leaf VPD is above midpoint, then releases cleanly at 64.5%.
    vpd_only_targets = resolve_manual_targets(
        resolve_effective_targets(GrowthPhase.EARLY_FLOWER, carbon_filter_installed=True),
        target_mode=ManualTargetMode.VPD_ONLY,
        target_vpd_kpa=0.90,
        carbon_filter_installed=True,
    )
    vpd_ceil_hold = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.MANUAL,
            targets=vpd_only_targets,
            temp_c=29.0,
            rh_pct=67.0,
            lung_temp_c=29.0,
            lung_rh_pct=67.0,
            actuators=(ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert _cmd(vpd_ceil_hold, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert vpd_ceil_hold.counters.climate_loop.dehumidifier_latched is True

    vpd_ceil_release = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.MANUAL,
            targets=vpd_only_targets,
            temp_c=29.0,
            rh_pct=64.5,
            lung_temp_c=29.0,
            lung_rh_pct=64.5,
            actuators=(ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert _cmd(vpd_ceil_release, ActuatorRole.DEHUMIDIFIER).turn_on is False
    assert vpd_ceil_release.counters.climate_loop.dehumidifier_latched is False

    # 6) Excluded OFF dehumidifier in Drying does not fake active_moisture_intervention or hide
    #    unmet_dehumidify_hours; an expired timed exclusion re-enables latching cleanly.
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    excl_off_dry = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=19.0,
            rh_pct=61.0,
            lung_temp_c=22.0,
            lung_rh_pct=70.0,
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent",
                    ActuatorRole.DEHUMIDIFIER,
                    is_on=False,
                    excluded=True,
                    excluded_until=now + timedelta(minutes=30),
                ),
            ),
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert excl_off_dry.active_moisture_intervention is False
    assert excl_off_dry.counters.climate_loop.dehumidifier_latched is False
    assert excl_off_dry.counters.unmet_demand.unmet_dehumidify_hours > 0.0

    expired_excl_dry = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=19.0,
            rh_pct=61.0,
            lung_temp_c=22.0,
            lung_rh_pct=70.0,
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent",
                    ActuatorRole.DEHUMIDIFIER,
                    is_on=False,
                    excluded=True,
                    excluded_until=now - timedelta(seconds=1),
                ),
            ),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=6)),
        )
    )
    assert expired_excl_dry.active_moisture_intervention is True
    assert expired_excl_dry.counters.climate_loop.dehumidifier_latched is True

    # 7) No-exhaust tent under missing_temp_failsafe never suspends humidifier for phantom exhaust;
    #    manual low-exhaust hold stops vpd_headroom_cool from deferring the tent humidifier.
    no_exh_hum = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=late,
            temp_c=None,
            rh_pct=30.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
            ),
            config=ControllerConfig(missing_temp_exhaust_floor_pct=85.0),
        )
    )
    assert _cmd(no_exh_hum, ActuatorRole.HUMIDIFIER).turn_on is True

    early_veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    held_exh_vpd = evaluate_tick(
        make_tick(
            now,
            targets=early_veg,
            temp_c=25.4,
            rh_pct=60.0,
            lung_temp_c=21.0,
            lung_rh_pct=75.0,
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh",
                    ActuatorRole.EXHAUST_FAN,
                    True,
                    20.0,
                    manual_hold_until=now + timedelta(minutes=20),
                ),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
            ),
        )
    )
    assert _cmd(held_exh_vpd, ActuatorRole.HUMIDIFIER).turn_on is True
