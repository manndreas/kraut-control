"""Tests for appliance hysteresis latches, day/night transitions, pre-dark purge, and dimming."""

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
    GrowthPhase,
    LightIntensityMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
)
from tools.simulate_climate import run_simulation


def test_tent_appliance_hysteresis_latches_to_midpoint_and_safety_clears() -> None:
    """Tent appliances stay latched until crossing band midpoint; safety/tending/standby reset."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    changed = now - timedelta(minutes=10)
    flower = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER
    )  # day 24-25 (mid 24.5), RH 48-52 (mid 50), VPD 1.2-1.4 (mid 1.3)

    # 1) Cooler latches ON above band high (26.0 °C), stays ON inside band above midpoint (24.8 °C),
    # releases at midpoint (24.5 °C), and does NOT re-latch during min_on_cycle_guard tail!
    cool_start = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 26.0, 50.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, False, last_changed_at=changed
                ),
            ),
        )
    )
    assert next(c for c in cool_start.commands if c.role is ActuatorRole.COOLER).turn_on is True
    assert cool_start.counters.climate_loop.cooler_latched is True

    # Inside band (24.8 °C > 24.5 °C midpoint): latch holds cooler ON!
    cool_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.8, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, True, last_changed_at=changed
                ),
            ),
            counters=cool_start.counters,
        )
    )
    assert next(c for c in cool_hold.commands if c.role is ActuatorRole.COOLER).turn_on is True
    assert cool_hold.counters.climate_loop.cooler_latched is True
    assert cool_hold.status is ControllerStatus.COOLING_ACTIVE

    # Crossed midpoint (24.5 °C <= 24.5 °C): even if min_on_cycle_guard keeps relay ON, latch clears!
    cool_min_on_tail = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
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
    tail_cmd = next(c for c in cool_min_on_tail.commands if c.role is ActuatorRole.COOLER)
    assert tail_cmd.turn_on is True
    assert tail_cmd.reason_key == "min_on_cycle_guard"
    assert cool_min_on_tail.counters.climate_loop.cooler_latched is False

    # 2) Heater latches ON below band low (23.0 °C), stays ON below midpoint (24.2 °C),
    # releases at midpoint (24.5 °C), and clears immediately on Standby / Tending.
    heat_start = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 50.0),
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed
                ),
            ),
        )
    )
    assert heat_start.counters.climate_loop.heater_latched is True
    heat_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.2, 50.0),
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=changed
                ),
            ),
            counters=heat_start.counters,
        )
    )
    assert next(c for c in heat_hold.commands if c.role is ActuatorRole.HEATER).turn_on is True
    assert heat_hold.counters.climate_loop.heater_latched is True

    # Tending & Standby clear all latches cleanly
    tending_clear = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
            maintenance_pause_until=now + timedelta(minutes=20),
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=changed
                ),
            ),
            counters=heat_hold.counters,
        )
    )
    assert tending_clear.counters.climate_loop.heater_latched is False
    standby_clear = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
            counters=heat_hold.counters,
        )
    )
    assert standby_clear.counters.climate_loop.heater_latched is False

    # 3) Dehumidifier & Humidifier hysteresis in VPD (day) and RH-only (night) modes
    # Day VPD mode: Early Flower target_leaf_vpd = 1.2-1.4 (mid 1.3), target_rh = 48-52 (mid 50).
    # At 24.0 °C / 51% RH (leaf 22.5 °C): VPD ~1.21 < 1.3 mid -> latched dehum keeps drying!
    dehum_day_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 51.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 45.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert (
        next(c for c in dehum_day_hold.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on
        is True
    )
    assert dehum_day_hold.counters.climate_loop.dehumidifier_latched is True

    # Heat-trap guard immediately overrides and clears dehum latch!
    dehum_heat_clear = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 51.0),
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert (
        next(c for c in dehum_heat_clear.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on
        is False
    )
    assert dehum_heat_clear.counters.climate_loop.dehumidifier_latched is False

    # Night RH-only mode: target_rh 48-52 (mid 50) -> dehum holds at 51% RH, releases at 49%;
    # humidifier holds at 49% RH, releases at 51%, and clears during pre-dark purge!
    dehum_night_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 51.0),
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert dehum_night_hold.counters.climate_loop.dehumidifier_latched is True

    hum_night_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 49.0),
            actuators=(
                ActuatorStateSnapshot(
                    "hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert next(c for c in hum_night_hold.commands if c.role is ActuatorRole.HUMIDIFIER).turn_on
    assert hum_night_hold.counters.climate_loop.humidifier_latched is True

    # Day VPD humidifier holds inside band above VPD mid (24.5 °C / 47% -> VPD ~1.37 > 1.30) and
    # clears on pre-dark purge.
    hum_day_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 47.0),
            actuators=(
                ActuatorStateSnapshot(
                    "hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert hum_day_hold.counters.climate_loop.humidifier_latched is True

    hum_purge_clear = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 47.0),
            actuators=(
                ActuatorStateSnapshot(
                    "hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert hum_purge_clear.counters.climate_loop.humidifier_latched is False

    # 4) Closed-loop simulator confirms bounded tent cooler transitions without edge flapping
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
    #    interpolated band is ~21.33-22.33 °C; tent 20.5 °C is cold but heater + room heat held!
    sunrise_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
            actuators=acts,
        )
    )
    sr_cmds = {c.role: c for c in sunrise_hold.commands}
    assert sr_cmds[ActuatorRole.HEATER].turn_on is False
    assert sunrise_hold.lung_room_demand is not None
    assert sunrise_hold.lung_room_demand.request_heat is False

    # Hard-cold bypass (< night.low - 1.0 = 19.0 °C or day deficit < -3.0 °C): heater engages!
    sunrise_cold_bypass = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 50.0),
            actuators=acts,
        )
    )
    assert (
        next(c for c in sunrise_cold_bypass.commands if c.role is ActuatorRole.HEATER).turn_on
        is True
    )
    assert sunrise_cold_bypass.lung_room_demand is not None
    assert sunrise_cold_bypass.lung_room_demand.request_heat is True

    # 2) Transition interpolation + feedforward at lights-off +10 min (< 30 min):
    #    interpolated band ~23.11-24.11 °C; tent 23.0 °C is above night band (21) yet cooler &
    #    room cool are suppressed while exhaust stays allowed when warm.
    sunset_hold = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            local_time=time(18, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.4, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.4, 50.0),
            actuators=acts,
        )
    )
    ss_cmds = {c.role: c for c in sunset_hold.commands}
    assert ss_cmds[ActuatorRole.COOLER].turn_on is False
    assert sunset_hold.lung_room_demand is not None
    assert sunset_hold.lung_room_demand.request_cool is False

    # Sunset hot bypass (temp_err > +2.5 °C above interpolated high ~24.1 °C -> 27.0 °C): cooler engages!
    sunset_hot_bypass = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            local_time=time(18, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
        )
    )
    assert (
        next(c for c in sunset_hot_bypass.commands if c.role is ActuatorRole.COOLER).turn_on is True
    )

    # 3) Lamp EMA: learn lamp_warmup_rise_c via EMA and use it past transition hold (ramp=0 -> hold=10m)
    cfg_zero_ramp = ControllerConfig(sunrise_ramp_minutes=0.0, sunset_ramp_minutes=0.0)
    t_start = datetime(2026, 6, 15, 6, 1, tzinfo=UTC)
    start_tick = evaluate_tick(
        TickSnapshot(
            now_utc=t_start,
            local_time=time(6, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=PersistentCounters(last_tick_utc=t_start - timedelta(minutes=2)),
        )
    )
    assert start_tick.counters.lights_on_start_temp_c == pytest.approx(20.5)

    # At +30 min, temp rose +4.0 °C -> first day initializes lamp_warmup_rise_c = 4.0 & clears start
    t_learn = datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    learn_day1 = evaluate_tick(
        TickSnapshot(
            now_utc=t_learn,
            local_time=time(6, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=start_tick.counters,
        )
    )
    assert learn_day1.counters.lamp_warmup_rise_c == pytest.approx(4.0)
    assert learn_day1.counters.lights_on_start_temp_c is None

    # Day 2 EMA update: prev=4.0, observed=2.0 -> 0.7*4.0 + 0.3*2.0 = 3.4
    learn_day2 = evaluate_tick(
        TickSnapshot(
            now_utc=t_learn,
            local_time=time(6, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.5, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=PersistentCounters(
                lamp_warmup_rise_c=4.0,
                lights_on_start_temp_c=20.5,
            ),
        )
    )
    assert learn_day2.counters.lamp_warmup_rise_c == pytest.approx(3.4)

    # At +15 min with ramp=0 (past 10 min transition hold): learned_rise=5.0 -> remaining=2.5 °C.
    # Tent 21.8 + 2.5 = 24.3 >= day.low (24.0) -> heater suppressed!
    ema_suppress = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 15, tzinfo=UTC),
            local_time=time(6, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.8, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=5.0),
        )
    )
    assert next(c for c in ema_suppress.commands if c.role is ActuatorRole.HEATER).turn_on is False

    # Same instant with weak lamp (learned_rise=0.5 -> remaining=0.25): 21.2 + 0.25 < 24.0 -> heats!
    ema_allow = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 15, tzinfo=UTC),
            local_time=time(6, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.2, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=0.5),
        )
    )
    assert next(c for c in ema_allow.commands if c.role is ActuatorRole.HEATER).turn_on is True

    # Edge guards in _update_lamp_warmup_learning: stale start past 35 min cleared, missing temp kept,
    # and thermal shutoff skips updating EMA.
    stale_clear = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 40, tzinfo=UTC),
            local_time=time(6, 40),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0),
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=3.0, lights_on_start_temp_c=20.0),
        )
    )
    assert stale_clear.counters.lights_on_start_temp_c is None
    assert stale_clear.counters.lamp_warmup_rise_c == pytest.approx(3.0)

    missing_temp = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 10, tzinfo=UTC),
            local_time=time(6, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 50.0),
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=3.0, lights_on_start_temp_c=20.0),
        )
    )
    assert missing_temp.counters.lights_on_start_temp_c == pytest.approx(20.0)

    shutoff_skip = evaluate_tick(
        TickSnapshot(
            now_utc=t_learn,
            local_time=time(6, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 44.0, 50.0),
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
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24, night 18-20, RH 40-48
    now = datetime(2026, 6, 15, 17, 50, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )

    # 1) Dry tent (23 °C / 32% RH -> ~40.7% RH at 19 °C night midpoint <= 48%): no purge & hum allowed
    dry_pre_dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 32.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 30.0),
            actuators=acts,
        )
    )
    dry_cmds = {c.role: c for c in dry_pre_dark.commands}
    assert dry_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "pre_dark_purge"
    assert dry_cmds[ActuatorRole.HUMIDIFIER].turn_on is True

    # 2) Moderate predicted night RH excess (23 °C / 40% RH -> ~50.8% at 19 °C, +2.8% over 48%):
    #    proportional purge floor strictly between min_exhaust (25%) and 70%
    mod_pre_dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 40.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 30.0),
            actuators=acts,
        )
    )
    mod_exh = next(c for c in mod_pre_dark.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert mod_exh.reason_key == "pre_dark_purge"
    assert 25.0 < (mod_exh.level_pct or 0.0) < 70.0

    # 3) Cold tent (20.5 °C < day low 22 °C) skips purge so exhaust never fights the heater
    cold_pre_dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 46.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 35.0),
            actuators=acts,
        )
    )
    cold_cmds = {c.role: c for c in cold_pre_dark.commands}
    assert cold_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "pre_dark_purge"
    assert cold_cmds[ActuatorRole.HEATER].turn_on is True

    # 4) Missing grow metrics in pre-dark window falls back conservatively to full purge
    blind_pre_dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, None),
            actuators=acts,
        )
    )
    blind_exh = next(c for c in blind_pre_dark.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert blind_exh.reason_key == "pre_dark_purge"
    assert blind_exh.level_pct == pytest.approx(70.0)


def test_smart_dehumidifier_heat_trap_and_cooler_as_dehumidifier() -> None:
    """Verify smart heat-trap mitigation (heating, spare exhaust, post-lights-off) & cooler dehum."""
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24, night 18-20, RH 40-48
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts_no_cooler = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )

    # 1) Cool intake with spare exhaust headroom (< 65% cap) mitigates compressor heat -> dehum runs!
    spare_exh = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.8, 52.0),  # 23.8 + 1.5 = 25.3 > 24.8
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, 20.0, 62.0
            ),  # cool but wetter AH -> drying_sat
            actuators=acts_no_cooler,
        )
    )
    spare_dehum = next(c for c in spare_exh.commands if c.role is ActuatorRole.DEHUMIDIFIER)
    assert spare_dehum.turn_on is True
    assert spare_exh.climate_conflict != "dehumidifying_heat_trap"

    # 2) Post-lights-off cooldown (< 30 min into dark) allows dehumidifier to knock down RH spike
    post_dark = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            local_time=time(18, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.5, 51.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.5, 51.0),
            actuators=acts_no_cooler,
        )
    )
    assert (
        next(c for c in post_dark.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on is True
    )

    # 3) Cold tent with narrow custom band where need_heating=True mitigates heat-trap check
    narrow_targets = replace(flower, day_temp_c=RangeBand(24.0, 24.1))
    heating_synergy = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=narrow_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.6, 51.0),  # 23.6 < 24.0 & 23.6+1.5 > 24.9
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.6, 51.0),
            actuators=acts_no_cooler,
        )
    )
    assert (
        next(c for c in heating_synergy.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on
        is True
    )

    # 4) True daytime heat-trap (tent=23.8, lung=23.8 -> no cool vent) WITH tent cooler:
    #    dehumidifier stays blocked, tent cooler steps in as dehumidifier ("active_cooling_dehumidify")!
    cooler_dehum = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.8, 52.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.8, 52.0),
            actuators=(
                *acts_no_cooler,
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    cd_cmds = {c.role: c for c in cooler_dehum.commands}
    assert cd_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert cd_cmds[ActuatorRole.DEHUMIDIFIER].reason_key == "dehumidifier_heat_trap_guard"
    assert cd_cmds[ActuatorRole.COOLER].turn_on is True
    assert cd_cmds[ActuatorRole.COOLER].reason_key == "active_cooling_dehumidify"
    assert cooler_dehum.counters.unmet_demand.unmet_dehumidify_hours == 0.0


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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
        )
    )
    off_light = next(c for c in off_res.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert off_light.level_pct == 100.0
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0, ppfd_umol=500.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=counters,
            config=cfg,
        )
    )
    light_s1 = next(c for c in res_step1.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert res_step1.counters.climate_loop.heat_limited_light_cut_pct == 2.0
    assert light_s1.reason_key == "heat_limited_light_dimming"
    assert light_s1.priority is PriorityTier.P3_AGRONOMIC_TARGET

    # Next tick with active cut freezes ppfd_target_dim_pct despite low measured PPFD (500 umol)
    frozen_ppfd = res_step1.counters.ppfd_target_dim_pct
    res_step2 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=1),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0, ppfd_umol=500.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=res_step1.counters,
            config=cfg,
        )
    )
    assert res_step2.counters.ppfd_target_dim_pct == frozen_ppfd
    assert res_step2.counters.climate_loop.heat_limited_light_cut_pct == 4.0

    # 3) Deadband hold (0 < temp_err < 0.8 °C) keeps cut steady; in-band (temp_err <= 0) ramps down
    res_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=2),
            local_time=time(12, 2),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.4, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.0, 50.0),
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
    assert res_hold.counters.climate_loop.heat_limited_light_cut_pct == 4.0

    res_recover = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=3),
            local_time=time(12, 3),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0),
            actuators=acts,
            counters=res_hold.counters,
            config=cfg,
        )
    )
    assert res_recover.counters.climate_loop.heat_limited_light_cut_pct == 2.0

    # 4) P1 thermal dimming (> 31 °C) still owns the light and freezes P3 cut
    res_p1 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=4),
            local_time=time(12, 4),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 34.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 30.0, 50.0),
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
    light_p1 = next(c for c in res_p1.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert light_p1.reason_key == "thermal_light_dimming"
    assert res_p1.counters.climate_loop.heat_limited_light_cut_pct == 4.0

    # 5) Respects min_dim_percent floor and resets on dark period / P0 thermal cutoff
    res_floor = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=5),
            local_time=time(12, 5),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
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
    light_fl = next(c for c in res_floor.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_fl.level_pct == 15.0

    res_dark = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 22, 0, tzinfo=UTC),
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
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
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 45.0),
            actuators=acts,
            config=quiet_cfg,
        )
    )
    circ_p3 = next(c for c in p3_heat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert circ_p3.level_pct == 40.0
    assert circ_p3.reason_key == "heat_spike_canopy_boost"
    assert circ_p3.priority is PriorityTier.P3_AGRONOMIC_TARGET

    # 2) P1 high_temp_override (> 31 °C) lifts quiet cap to full max_circulation_pct (80%)
    p1_heat = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 33.0, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 28.0, 45.0),
            actuators=acts,
            config=quiet_cfg,
        )
    )
    circ_p1 = next(c for c in p1_heat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert circ_p1.level_pct == 80.0
    assert circ_p1.reason_key == "heat_spike_canopy_boost"
    assert circ_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Drying keeps gentle anti-case-hardening lock even during a warm spike
    dry_heat = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.5, 55.0),
            actuators=acts,
        )
    )
    circ_dry = next(c for c in dry_heat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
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
    #    defers tent heater, reporting HEATING (passive_exhaust_heating) with 0 unmet heating!
    passive_warm = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 42.0),
            actuators=acts,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    pw_cmds = {c.role: c for c in passive_warm.commands}
    assert pw_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "passive_exhaust_heating"
    assert (pw_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0
    assert pw_cmds[ActuatorRole.HEATER].turn_on is False
    assert passive_warm.status is ControllerStatus.HEATING
    assert passive_warm.reason_key == "passive_exhaust_heating"
    assert passive_warm.counters.unmet_demand.unmet_heating_hours == 0.0

    # 2) Larger deficit (-2.0 °C <= -1.5 °C) engages tent heater alongside passive exhaust heating
    deep_cold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 42.0),
            actuators=acts,
        )
    )
    dc_cmds = {c.role: c for c in deep_cold.commands}
    assert dc_cmds[ActuatorRole.HEATER].turn_on is True
    assert (dc_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0

    # 3) Warm WET room while tent already needs drying (58% RH > 55%): do NOT pull wet air in
    warm_wet = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 65.0),
            actuators=acts,
        )
    )
    ww_cmds = {c.role: c for c in warm_wet.commands}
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
    #    exhaust holds low, dehumidifier deferred, heater warms gently inside band!
    low_vpd = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.1, 47.5),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 42.0),
            actuators=acts,
        )
    )
    lv_cmds = {c.role: c for c in low_vpd.commands}
    assert lv_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "retain_heat_or_moisture"
    assert lv_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert lv_cmds[ActuatorRole.HEATER].turn_on is True
    assert lv_cmds[ActuatorRole.HEATER].reason_key == "vpd_thermal_headroom_heating"

    # 2) High VPD in warmer part of band (25.4 °C, 60.0% RH >= 60% -> Leaf VPD ~1.02 kPa, err +0.02)
    #    with cool moist intake (21 °C, 75% RH): exhaust gently cools & humidifier deferred!
    high_vpd = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=early_veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.4, 60.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 75.0),
            actuators=acts,
        )
    )
    hv_cmds = {c.role: c for c in high_vpd.commands}
    assert hv_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "vpd_thermal_headroom_cooling"
    assert (hv_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0
    assert hv_cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert hv_cmds[ActuatorRole.HEATER].turn_on is False


def test_default_sunrise_ramp_uses_learned_lamp_warmup_horizon() -> None:
    """Default 20-min sunrise ramp projects learned lamp_warmup_rise_c across the 30-45 min window."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 6, 32, tzinfo=UTC)  # +32 min past 06:00 lights-on
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )
    default_cfg = ControllerConfig()  # sunrise_ramp_minutes=20.0 -> initial hold=30.0 min

    # At +32 min with strong learned lamp warmup (4.5 °C), remaining rise = 4.5*(13/45) = 1.3 °C.
    # Tent 22.9 + 1.3 = 24.2 >= day.low (24.0) -> heater stays suppressed!
    strong_lamp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 32),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.9, 50.0),
            config=default_cfg,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=4.5),
        )
    )
    assert next(c for c in strong_lamp.commands if c.role is ActuatorRole.HEATER).turn_on is False

    # Same instant with weak learned lamp warmup (0.5 °C) -> 22.9 + 0.14 < 24.0 -> heater engages!
    weak_lamp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 32),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.9, 50.0),
            config=default_cfg,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=0.5),
        )
    )
    assert next(c for c in weak_lamp.commands if c.role is ActuatorRole.HEATER).turn_on is True


def test_vpd_headroom_drying_no_deadlock_and_heater_hysteresis() -> None:
    """DRYING without heat source never deadlocks drying; VPD headroom heater uses release hysteresis."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) DRYING (18-20 °C, RH 55-60%, VPD 0.75-1.05, lock_light_off=True) with NO heater and cooler room:
    #    18.2 °C / 59.5% RH -> Leaf VPD ~0.84 kPa? Use 18.2 °C / 60.0% RH? Check VPD:
    #    At 18.0 °C / 60.0% RH: es=2.064, ea=1.238, air_vpd=0.826 -> in-band.
    #    Use custom low VPD: at 18.1 °C, leaf_temp_c=16.8 °C, RH=59.5% -> VPD < 0.75 while RH <= 60%!
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    drying_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )
    res_dry = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.1, 59.5, leaf_temperature_c=16.8),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 17.5, 40.0),
            actuators=drying_acts,
        )
    )
    dry_cmds = {c.role: c for c in res_dry.commands}
    assert dry_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "retain_heat_or_moisture"
    assert (dry_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0

    # 2) VPD headroom heater engages below high - 0.35 (23.65 °C), holds ON at 23.80 °C (between
    #    high - 0.35 and high - 0.15) while heater_latched=True, and releases OFF at 23.85 °C.
    late_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER
    )  # day 22-24 °C, RH 42-48, VPD 1.3-1.6
    heat_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, True),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )
    # 23.80 °C / 47.8% RH with leaf_temp 22.0 °C -> VPD ~1.22 < 1.30 (vpd_err < 0)
    unlatched_mid = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.80, 47.8, leaf_temperature_c=22.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 42.0),
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=False)),
        )
    )
    assert next(c for c in unlatched_mid.commands if c.role is ActuatorRole.HEATER).turn_on is False

    latched_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.80, 47.8, leaf_temperature_c=22.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 42.0),
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=True)),
        )
    )
    latched_heater = next(c for c in latched_hold.commands if c.role is ActuatorRole.HEATER)
    assert latched_heater.turn_on is True
    assert latched_heater.reason_key == "vpd_thermal_headroom_heating"
    assert latched_hold.counters.climate_loop.heater_latched is True

    latched_release = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.85, 47.8, leaf_temperature_c=22.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 42.0),
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=True)),
        )
    )
    assert (
        next(c for c in latched_release.commands if c.role is ActuatorRole.HEATER).turn_on is False
    )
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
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
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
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
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 48.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(
                    pi_integral_error=29.0, exhaust_saturated_seconds=180.0
                ),
            ),
        )
    )
    hold_exh = next(c for c in hold_res.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert 90.0 <= (hold_exh.level_pct or 0.0) < 95.0
    assert hold_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(180.0)
    assert hold_res.lung_room_demand is not None
    assert hold_res.lung_room_demand.request_cool is True

    # Below 90% cap (~60%): decays linearly by dt_seconds (180 - 30 = 150 s)
    decay_res = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 48.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now,
                climate_loop=ClimateLoopState(
                    pi_integral_error=10.0, exhaust_saturated_seconds=180.0
                ),
            ),
        )
    )
    decay_exh = next(c for c in decay_res.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert (decay_exh.level_pct or 0.0) < 90.0
    assert decay_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(150.0)

    # 2) Pre-dark purge cold hysteresis: Late Flower day_temp_c.low = 22.0 °C.
    #    At 21.8 °C (within 0.3 °C margin), purge remains active; at 21.6 °C (< 21.7 °C), purge aborts!
    late = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    purge_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )
    within_margin = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 17, 50, tzinfo=UTC),
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.8, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 35.0),
            actuators=purge_acts,
        )
    )
    wm_cmds = {c.role: c for c in within_margin.commands}
    assert wm_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "pre_dark_purge"
    assert wm_cmds[ActuatorRole.HEATER].turn_on is False

    below_margin = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 17, 50, tzinfo=UTC),
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.6, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 35.0),
            actuators=purge_acts,
        )
    )
    bm_cmds = {c.role: c for c in below_margin.commands}
    assert bm_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "pre_dark_purge"
    assert bm_cmds[ActuatorRole.HEATER].turn_on is True
