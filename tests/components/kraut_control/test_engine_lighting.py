"""Tests for photoperiod windows, PPFD/DLI ramps, dark-period guards, and light modes."""

from __future__ import annotations

import math
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from custom_components.kraut_control.engine import (
    LIGHT_LEAK_EVENT_CODES,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    LightIntensityMode,
    LimitInfo,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    SharedLungRoomTargets,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_tick,
    is_manual_inspection_light_active,
    is_time_in_window,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.lighting import (
    LightScheduleParams,
    _evaluate_dark_period_guards,
    _evaluate_light_power_fault,
    evaluate_light_schedule,
)
from custom_components.kraut_control.engine.photoperiod import (
    evaluate_effective_photoperiod,
    evaluate_photoperiod_window,
    integrate_dli_step,
    resolve_local_cycle_anchors,
)

from ._helpers import full_actuators, make_tick


def test_manual_inspection_light_active_single_source_rules() -> None:
    """Entities and UI share one rule: Advisor/guarded dark/P0 cancel, Standby stays allowed."""
    now = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)

    def _active(
        *,
        until: datetime | None = now + timedelta(minutes=5),
        mode: OperatingMode = OperatingMode.AUTOPILOT,
        guard: bool = False,
        lit: bool = True,
        status: ControllerStatus | None = ControllerStatus.OPTIMAL,
    ) -> bool:
        return is_manual_inspection_light_active(
            inspection_until=until,
            now_utc=now,
            operating_mode=mode,
            dark_period_guard=guard,
            photo_is_lights_on=lit,
            status=status,
        )

    assert _active() is True
    assert _active(until=None) is False
    assert _active(until=now) is False
    assert _active(until=now - timedelta(seconds=1)) is False
    # Curing tents are parked in Standby but still need their inspection light.
    assert _active(mode=OperatingMode.STANDBY) is True
    assert _active(mode=OperatingMode.MANUAL) is True
    assert _active(mode=OperatingMode.ADVISOR) is False
    # Guarded flowering dark period cancels the timer; unguarded darkness does not.
    assert _active(lit=False, guard=True) is False
    assert _active(lit=False) is True
    for emergency in (
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
    ):
        assert _active(status=emergency) is False
    assert _active(status=None) is True


def test_photoperiod_windows_ramps_thermal_protection_and_guards() -> None:
    """Verify overnight wrap, sunrise/sunset dead-zone ramps, thermal cutoff, and dark guards."""
    assert is_time_in_window(time(23, 0), time(22, 0), time(7, 0)) is True
    assert is_time_in_window(time(22, 0), time(22, 0), time(7, 0)) is True
    assert is_time_in_window(time(7, 0), time(22, 0), time(7, 0)) is False
    assert is_time_in_window(time(12, 0), time(22, 0), time(7, 0)) is False
    assert is_time_in_window(time(8, 0), time(8, 0), time(16, 0)) is True
    assert is_time_in_window(time(12, 0), time(8, 0), time(16, 0)) is True
    assert is_time_in_window(time(16, 0), time(8, 0), time(16, 0)) is False
    assert is_time_in_window(time(7, 59), time(8, 0), time(16, 0)) is False
    assert is_time_in_window(time(12, 0), time(8, 0), time(8, 0)) is True

    # 24/0 and locked-off edge cases
    win_24 = evaluate_photoperiod_window(time(3, 0), lights_on_time=time(6, 0), hours_on=24.0)
    assert win_24.is_lights_on is True
    assert win_24.minutes_into_period == 1440.0
    assert win_24.minutes_until_transition == 1440.0
    assert win_24.in_pre_dark_purge is False
    win_off = evaluate_photoperiod_window(
        time(12, 0), lights_on_time=time(6, 0), hours_on=12.0, lock_light_off=True
    )
    assert win_off.is_lights_on is False
    assert win_off.minutes_into_period == 1440.0
    assert win_off.minutes_until_transition == 1440.0
    assert win_off.in_pre_dark_purge is False

    # Sunrise midpoint (10 min into 20-min ramp with min_dim=10% -> 55%)
    win_sunrise = evaluate_photoperiod_window(time(6, 10), lights_on_time=time(6, 0), hours_on=12.0)
    dec_sunrise = evaluate_light_schedule(
        win_sunrise,
        LightScheduleParams(hours_on=12.0, min_dim_percent=10.0, sunrise_ramp_minutes=20.0),
    )
    assert dec_sunrise.turn_on is True
    assert dec_sunrise.level_pct == pytest.approx(55.0)
    assert dec_sunrise.reason_key == "sunrise_ramp"
    assert dec_sunrise.limit == LimitInfo("light_min_dim", 50.0, 55.0)

    # Sunset + pre-dark purge (10 min before lights-off at 18:00)
    win_sunset = evaluate_photoperiod_window(
        time(17, 50), lights_on_time=time(6, 0), hours_on=12.0, pre_dark_purge_minutes=20.0
    )
    assert win_sunset.in_pre_dark_purge is True
    dec_sunset = evaluate_light_schedule(
        win_sunset,
        LightScheduleParams(hours_on=12.0, min_dim_percent=10.0, sunset_ramp_minutes=20.0),
    )
    assert dec_sunset.level_pct == pytest.approx(55.0)
    assert dec_sunset.reason_key == "sunset_ramp"
    assert dec_sunset.limit == LimitInfo("light_min_dim", 50.0, 55.0)

    # Thermal linear dimming at 37 °C (halfway between 31 and 43 °C -> 55%) & P0 shutoff at 43.5 °C
    win_midday = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=12.0)
    dec_dim = evaluate_light_schedule(
        win_midday, LightScheduleParams(hours_on=12.0, canopy_temp_c=37.0)
    )
    assert dec_dim.thermal_dimming_active is True
    assert dec_dim.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert dec_dim.level_pct == pytest.approx(55.0)

    dec_cutoff = evaluate_light_schedule(
        win_midday, LightScheduleParams(hours_on=12.0, canopy_temp_c=43.5)
    )
    assert dec_cutoff.turn_on is False
    assert dec_cutoff.thermal_shutoff_active is True
    assert dec_cutoff.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # DLI integration & dark-period / wattage guards
    assert integrate_dli_step(
        10.0,
        dt_seconds=3600.0,
        is_lights_on=True,
        measured_ppfd_umol=None,
        nominal_ppfd_umol=800.0,
        dim_level_pct=50.0,
    ) == pytest.approx(11.44)
    assert integrate_dli_step(
        10.0,
        dt_seconds=3600.0,
        is_lights_on=False,
        measured_ppfd_umol=800.0,
        nominal_ppfd_umol=800.0,
        dim_level_pct=100.0,
    ) == pytest.approx(10.0)

    events_on_zero_w = _evaluate_light_power_fault(
        scheduled_on=True,
        observed_power_w=0.0,
    )
    assert len(events_on_zero_w) == 1
    assert events_on_zero_w[0].code == "grow_light_no_power"
    assert events_on_zero_w[0].priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD

    events_dark_faults = (
        *_evaluate_light_power_fault(
            scheduled_on=False,
            observed_power_w=120.0,
        ),
        *_evaluate_dark_period_guards(
            is_dark=True,
            dark_period_light_leak_guard=True,
            tent_door_open=True,
        ),
    )
    assert {e.code for e in events_dark_faults} == {
        "grow_light_stuck_on",
        "flowering_dark_period_door_open",
    }


def test_contact_debounce_window_and_door_delays_and_dark_leak_immediacy() -> None:
    """Verify room window/door open-delay debouncing and immediate dark-period light-leak alerts."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    flower_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Room window/door opened 5s ago (< 30s delay): NOT paused yet, schedules exact wakeup!
    win_opened_at = now - timedelta(seconds=5)
    brief_win = evaluate_tick(
        make_tick(
            now,
            targets=flower_targets,
            temp_c=27.0,
            rh_pct=52.0,
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM,
                26.5,
                40.0,
                contact_open=True,
                contact_open_since_utc=win_opened_at,
            ),
            actuators=full_actuators(now),
        )
    )
    assert brief_win.lung_room_demand is not None
    assert brief_win.lung_room_demand.window_open is False
    assert brief_win.next_wakeup_utc == win_opened_at + timedelta(seconds=30)

    # After 35s (>= 30s delay), window_open engages cleanly
    sustained_win = evaluate_tick(
        make_tick(
            now,
            targets=flower_targets,
            temp_c=24.5,
            rh_pct=50.0,
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM,
                21.0,
                45.0,
                contact_open=True,
                contact_open_since_utc=now - timedelta(seconds=35),
            ),
            actuators=full_actuators(now),
        )
    )
    assert sustained_win.status is ControllerStatus.PAUSED_WINDOW_OPEN
    assert sustained_win.lung_room_demand is not None
    assert sustained_win.lung_room_demand.window_open is True

    # Tent door opened 4s ago (< 10s delay): daytime auto-tending waits (no 2-min latch!),
    # while dark-period flowering light-leak alert still fires IMMEDIATELY (0s)!
    door_4s = now - timedelta(seconds=4)
    brief_door_day = evaluate_tick(
        make_tick(
            now,
            targets=flower_targets,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                24.5,
                50.0,
                contact_open=True,
                contact_open_since_utc=door_4s,
            ),
            actuators=full_actuators(now),
            config=ControllerConfig(auto_tending_enabled=True, tent_door_open_delay_seconds=10.0),
        )
    )
    assert brief_door_day.status is ControllerStatus.OPTIMAL
    assert brief_door_day.counters.last_door_open_utc is None
    assert brief_door_day.next_wakeup_utc == door_4s + timedelta(seconds=10)

    dark_leak_instant = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=flower_targets,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                20.5,
                50.0,
                contact_open=True,
                contact_open_since_utc=now - timedelta(seconds=1),
            ),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert any(
        ev.code == "flowering_dark_period_door_open" for ev in dark_leak_instant.safety_events
    )


def test_lamp_on_during_guarded_dark_period_raises_light_leak_event() -> None:
    """An observed-on lamp in a guarded flowering dark period raises a safety event."""
    now = datetime(2026, 12, 10, 2, 0, tzinfo=UTC)
    cfg = ControllerConfig(lights_on_time=time(6, 0))
    flower_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    assert flower_targets.dark_period_light_leak_guard

    def _tick(
        *,
        local: time = time(2, 0),
        lamp_on: bool = True,
        targets: EffectivePhaseTargets = flower_targets,
        maintenance: bool = False,
    ) -> set[str]:
        res = evaluate_tick(
            make_tick(
                now,
                local_time=local,
                targets=targets,
                temp_c=20.5,
                rh_pct=50.0,
                actuators=(
                    ActuatorStateSnapshot(
                        "light.led", ActuatorRole.GROW_LIGHT, lamp_on, 100.0 if lamp_on else 0.0
                    ),
                ),
                config=cfg,
                maintenance_pause_until=now + timedelta(minutes=20) if maintenance else None,
            )
        )
        return {ev.code for ev in res.safety_events}

    assert "flowering_dark_period_light_on" in _tick()
    assert "flowering_dark_period_light_on" not in _tick(lamp_on=False)
    # Tending/maintenance may legitimately light the tent, same exemption as the door rule.
    assert "flowering_dark_period_light_on" not in _tick(maintenance=True)
    # Vegetative phases have no flowering dark-period guard.
    assert "flowering_dark_period_light_on" not in _tick(
        targets=resolve_effective_targets(GrowthPhase.EARLY_VEG)
    )
    # Lights switch off at 18:00 (12h from 06:00): the tick still seeing the lamp on right after
    # the boundary must not raise a false alarm; once the 2-minute grace expires, it must.
    assert "flowering_dark_period_light_on" not in _tick(local=time(18, 1, 59))
    assert "flowering_dark_period_light_on" in _tick(local=time(18, 2))
    assert "flowering_dark_period_light_on" in _tick(local=time(18, 10))


def test_grow_light_phase_preset_and_ppfd_target_slew_and_shadow_clamp() -> None:
    """Verify PHASE_PRESET and PPFD_TARGET slew limits, shadow clamp, and frozen loop behavior."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    seedling_targets = resolve_effective_targets(GrowthPhase.SEEDLING)

    # Grow-light modes: PHASE_PRESET (35% in Seedling) & PPFD_TARGET (slew + shadow clamp!)
    light_seedling = evaluate_tick(
        make_tick(
            now,
            targets=seedling_targets,
            temp_c=24.5,
            rh_pct=66.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 35.0),),
            config=ControllerConfig(light_intensity_mode=LightIntensityMode.PHASE_PRESET),
        )
    )
    l_cmd = next(c for c in light_seedling.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert l_cmd.level_pct == pytest.approx(35.0)
    assert l_cmd.reason_key == "phase_light_preset"

    # PPFD_TARGET: in-band holds 40%; out-of-band slews <= 2%/tick; occluded sensor
    # (<= 10 µmol/m²/s while already lit) holds current 60% instead of ramping upward.
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=18.0)
    band = seedling_targets.target_ppfd_umol
    assert band is not None
    dec_hold = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            phase_default_pct=35.0,
            measured_ppfd_umol=band.midpoint,
            target_ppfd_band=band,
            current_light_pct=40.0,
        ),
    )
    assert dec_hold.level_pct == pytest.approx(40.0)
    assert dec_hold.ppfd_target_dim_pct == pytest.approx(40.0)
    assert dec_hold.ppfd_occluded is False

    dec_up = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            phase_default_pct=35.0,
            measured_ppfd_umol=band.low - 80.0,
            target_ppfd_band=band,
            current_light_pct=40.0,
        ),
    )
    assert 40.0 < dec_up.level_pct <= 42.0
    assert dec_up.ppfd_target_dim_pct == pytest.approx(dec_up.level_pct)
    assert dec_up.ppfd_occluded is False

    dec_down = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            phase_default_pct=35.0,
            measured_ppfd_umol=band.high + 100.0,
            target_ppfd_band=band,
            current_light_pct=40.0,
        ),
    )
    assert 38.0 <= dec_down.level_pct < 40.0
    assert dec_down.ppfd_target_dim_pct == pytest.approx(dec_down.level_pct)
    assert dec_down.ppfd_occluded is False

    dec_shadow_cap = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            phase_default_pct=35.0,
            measured_ppfd_umol=10.0,
            target_ppfd_band=band,
            current_light_pct=60.0,
        ),
    )
    assert dec_shadow_cap.level_pct == pytest.approx(60.0)
    assert dec_shadow_cap.ppfd_target_dim_pct == pytest.approx(60.0)
    assert dec_shadow_cap.ppfd_occluded is True

    dec_frozen = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            phase_default_pct=35.0,
            measured_ppfd_umol=10.0,
            target_ppfd_band=band,
            current_light_pct=None,
            freeze_ppfd_loop=True,
        ),
    )
    assert dec_frozen.level_pct == pytest.approx(35.0)
    assert dec_frozen.ppfd_target_dim_pct == pytest.approx(35.0)
    assert dec_frozen.ppfd_occluded is False


def test_circulation_quiet_hours_mold_override_and_inspection_status() -> None:
    """Verify circulation quiet-hours caps, P1 mold override, inspection, and drying floor."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    flower_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # Circulation quiet-hours cap (Late Veg: target 55-60%, hard_max 65%, RH=63.5% -> boost
    # capped to 35% in quiet hours!) vs P1 mold override + Inspection Light headline status!
    quiet_circ = evaluate_tick(
        make_tick(
            now,
            local_time=time(23, 30),
            phase=GrowthPhase.LATE_VEG,
            temp_c=24.5,
            rh_pct=63.5,
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 30.0),
            ),
            config=ControllerConfig(
                lights_on_time=time(18, 0),
                min_circulation_pct=25.0,
                max_circulation_pct=80.0,
                quiet_hours_enabled=True,
                quiet_max_circulation_pct=35.0,
            ),
        )
    )
    c_quiet = next(c for c in quiet_circ.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert c_quiet.level_pct == pytest.approx(35.0)

    mold_circ = evaluate_tick(
        make_tick(
            now,
            local_time=time(23, 30),
            targets=flower_targets,
            temp_c=24.0,
            rh_pct=75.0,
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 30.0),
            ),
            config=ControllerConfig(
                lights_on_time=time(18, 0),
                min_circulation_pct=0.0,
                max_circulation_pct=85.0,
                quiet_hours_enabled=True,
                quiet_max_circulation_pct=30.0,
            ),
        )
    )
    c_mold = next(c for c in mold_circ.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert c_mold.level_pct == pytest.approx(85.0)

    insp_tick = evaluate_tick(
        make_tick(
            now,
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=58.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            inspection_light_until=now + timedelta(minutes=8),
        )
    )
    assert insp_tick.status is ControllerStatus.INSPECTION_LIGHT

    # Tending active with circulation fan at 0% min_circulation_pct turns circulation off cleanly
    tend_zero_circ = evaluate_tick(
        make_tick(
            now,
            targets=flower_targets,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 30.0),
            ),
            config=ControllerConfig(min_circulation_pct=0.0),
            maintenance_pause_until=now + timedelta(minutes=15),
        )
    )
    assert (
        next(c for c in tend_zero_circ.commands if c.role is ActuatorRole.CIRCULATION_FAN).turn_on
        is False
    )
    # Drying with mold_risk enforces 20% anti-stagnation floor even if drying_circulation_pct=10%
    dry_mold_circ = evaluate_tick(
        make_tick(
            now,
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=75.0,
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 10.0),
            ),
            config=ControllerConfig(drying_circulation_pct=10.0),
        )
    )
    assert next(
        c for c in dry_mold_circ.commands if c.role is ActuatorRole.CIRCULATION_FAN
    ).level_pct == pytest.approx(20.0)


def test_lung_room_status_enum_branches_in_arbiter() -> None:
    """Exercise all LungRoomStatus enum branches in arbitrate_lung_room."""
    full_room = SharedLungRoomTargets(
        ventilation_id="fan.rv",
        dehumidifier_id="hum.dehum",
        humidifier_id="hum.hum",
        cooler_id="clim.ac",
        heater_id="clim.heat",
    )
    assert arbitrate_lung_room([], full_room).status is LungRoomStatus.STANDBY
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.STANDBY,
                    GrowthPhase.CURING,
                    PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                    window_open=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.PAUSED_WINDOW_OPEN
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.LATE_FLOWER,
                    PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    room_mold_breach=True,
                    request_dehumidify=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.MOLD_GUARD
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_VEG,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_humidify=True,
                    throttle_ventilation=True,
                )
            ],
            SharedLungRoomTargets(ventilation_id="fan.rv"),
        ).status
        is LungRoomStatus.VENTILATION_THROTTLED
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_FLOWER,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    desired_ventilation_pct=75.0,
                )
            ],
            SharedLungRoomTargets(ventilation_id="fan.rv"),
        ).status
        is LungRoomStatus.VENTILATION_BOOST
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_VEG,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_heat=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.HEATING
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_VEG,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_humidify=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.HUMIDIFYING
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_FLOWER,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_dehumidify=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.DEHUMIDIFYING
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_FLOWER,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_cool=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.COOLING
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_VEG,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.IDLE
    )


def test_ppfd_ramps_thermal_quantization_inspection_and_drying_quiet() -> None:
    """Verify PPFD state persistence, inspection light precedence/standby, & drying quiet."""
    now = datetime(2026, 6, 15, 6, 5, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # default_light_intensity_pct=100
    veg = resolve_effective_targets(GrowthPhase.LATE_VEG)  # default_light_intensity_pct=75

    # 1) PPFD_TARGET sunrise ramp must ramp toward phase target (75%), NOT pin at min_dim (10%)!
    cfg_ppfd = ControllerConfig(
        lights_on_time=time(6, 0),
        sunrise_ramp_minutes=20.0,
        sunset_ramp_minutes=20.0,
        min_dim_percent=10.0,
        light_intensity_mode=LightIntensityMode.PPFD_TARGET,
    )
    t0 = evaluate_tick(
        make_tick(
            now,
            local_time=time(6, 0),
            targets=veg,
            temp_c=24.0,
            rh_pct=55.0,
            ppfd_umol=100.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            config=cfg_ppfd,
        )
    )
    assert t0.counters.ppfd_target_dim_pct == pytest.approx(75.0)
    assert next(c for c in t0.commands if c.role is ActuatorRole.GROW_LIGHT).level_pct == 10.0

    # Tick 1 (10 min into 20 min sunrise, hardware reports 10%): ramps halfway to 75% -> 42.5%!
    t1 = evaluate_tick(
        make_tick(
            now + timedelta(minutes=10),
            local_time=time(6, 10),
            targets=veg,
            temp_c=24.0,
            rh_pct=55.0,
            ppfd_umol=100.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 10.0),),
            counters=t0.counters,
            config=cfg_ppfd,
        )
    )
    assert t1.counters.ppfd_target_dim_pct == pytest.approx(75.0)
    assert next(
        c for c in t1.commands if c.role is ActuatorRole.GROW_LIGHT
    ).level_pct == pytest.approx(42.5)

    # 2) PPFD_TARGET sunset ramp stays linear even when hardware reads back dimmed sunset value
    t_sun = evaluate_tick(
        make_tick(
            now + timedelta(hours=17, minutes=50),
            local_time=time(23, 50),
            targets=veg,
            temp_c=24.0,
            rh_pct=55.0,
            ppfd_umol=200.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 42.5),),
            counters=t1.counters,
            config=cfg_ppfd,
        )
    )
    assert t_sun.counters.ppfd_target_dim_pct == pytest.approx(75.0)
    assert next(
        c for c in t_sun.commands if c.role is ActuatorRole.GROW_LIGHT
    ).level_pct == pytest.approx(42.5)

    # 3) PPFD_TARGET accumulates sub-deadband steps across ticks even when quantized HW stays at 70%
    counters_acc = PersistentCounters(ppfd_target_dim_pct=70.0)
    for step in range(4):
        tick = evaluate_tick(
            make_tick(
                now + timedelta(hours=6, seconds=30 * step),
                local_time=time(12, 0),
                targets=flower,
                temp_c=24.0,
                rh_pct=50.0,
                ppfd_umol=530.0,
                actuators=(
                    ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 70.0),
                ),
                counters=counters_acc,
                config=cfg_ppfd,
            )
        )
        counters_acc = tick.counters
    assert counters_acc.ppfd_target_dim_pct is not None
    assert counters_acc.ppfd_target_dim_pct > 73.0

    # 4) Thermal dimming & inspection dim preserve ppfd_target_dim_pct instead of collapsing it
    saved_target = counters_acc.ppfd_target_dim_pct
    t_hot = evaluate_tick(
        make_tick(
            now + timedelta(hours=7),
            local_time=time(13, 0),
            targets=flower,
            temp_c=35.0,
            rh_pct=50.0,
            ppfd_umol=500.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 55.0),),
            counters=counters_acc,
            config=cfg_ppfd,
        )
    )
    assert t_hot.counters.ppfd_target_dim_pct == pytest.approx(saved_target)
    t_insp_ppfd = evaluate_tick(
        make_tick(
            now + timedelta(hours=7, minutes=1),
            local_time=time(13, 1),
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            ppfd_umol=100.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            counters=t_hot.counters,
            config=cfg_ppfd,
            inspection_light_until=now + timedelta(hours=7, minutes=10),
        )
    )
    assert t_insp_ppfd.counters.ppfd_target_dim_pct == pytest.approx(saved_target)

    # 5) INSPECTION_LIGHT outranks P3 cooling/dehumidifying status
    t_insp_cool = evaluate_tick(
        make_tick(
            now + timedelta(hours=6),
            local_time=time(12, 0),
            targets=flower,
            temp_c=28.0,
            rh_pct=48.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 50.0),
            ),
            inspection_light_until=now + timedelta(hours=6, minutes=5),
        )
    )
    assert t_insp_cool.status is ControllerStatus.INSPECTION_LIGHT

    # 6) INSPECTION_LIGHT works in STANDBY / CURING and auto-turns OFF on exact expiry wakeup
    exp_at = now + timedelta(seconds=15)
    t_curing_on = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            phase=GrowthPhase.CURING,
            temp_c=19.0,
            rh_pct=60.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            inspection_light_until=exp_at,
        )
    )
    assert t_curing_on.status is ControllerStatus.INSPECTION_LIGHT
    assert t_curing_on.next_wakeup_utc == exp_at
    assert next(c for c in t_curing_on.commands if c.role is ActuatorRole.GROW_LIGHT).turn_on

    t_curing_exp = evaluate_tick(
        make_tick(
            exp_at,
            local_time=time(12, 0, 15),
            operating_mode=OperatingMode.STANDBY,
            phase=GrowthPhase.CURING,
            temp_c=19.0,
            rh_pct=60.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=exp_at,
        )
    )
    assert t_curing_exp.status is ControllerStatus.STANDBY
    assert (
        next(c for c in t_curing_exp.commands if c.role is ActuatorRole.GROW_LIGHT).turn_on is False
    )

    # 7) DRYING honors quiet_max_circulation_pct (< 25%) when not in mold_risk
    dry_quiet = evaluate_tick(
        make_tick(
            now,
            local_time=time(23, 30),
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=58.0,
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 25.0),
            ),
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_circulation_pct=15.0,
            ),
        )
    )
    assert next(
        c for c in dry_quiet.commands if c.role is ActuatorRole.CIRCULATION_FAN
    ).level_pct == pytest.approx(15.0)


def test_ppfd_ceiling_occlusion_shared_power_standby_stability_and_arbiter_setpoints() -> None:
    """Verify PPFD full range + occlusion, shared power dedup, Standby, & stability."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)

    # 1) PPFD_TARGET reaches beyond 60% up to max_light_intensity_pct (90%) for weak fixtures,
    # while <= 10 µmol/m²/s while already lit freezes output and emits ppfd_sensor_occluded!
    cfg_ppfd = ControllerConfig(
        lights_on_time=time(6, 0),
        sunrise_ramp_minutes=0.0,
        sunset_ramp_minutes=0.0,
        max_light_intensity_pct=90.0,
        light_intensity_mode=LightIntensityMode.PPFD_TARGET,
    )
    weak_res = evaluate_tick(
        make_tick(
            now,
            targets=seedling,
            temp_c=24.5,
            rh_pct=66.0,
            ppfd_umol=90.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 89.0),),
            counters=PersistentCounters(ppfd_target_dim_pct=89.0),
            config=cfg_ppfd,
        )
    )
    assert weak_res.counters.ppfd_target_dim_pct == pytest.approx(90.0)
    assert next(
        c for c in weak_res.commands if c.role is ActuatorRole.GROW_LIGHT
    ).level_pct == pytest.approx(90.0)
    assert not any(ev.code == "ppfd_sensor_occluded" for ev in weak_res.safety_events)

    occ_res = evaluate_tick(
        make_tick(
            now,
            targets=seedling,
            temp_c=24.5,
            rh_pct=66.0,
            ppfd_umol=4.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 65.0),),
            counters=PersistentCounters(ppfd_target_dim_pct=65.0),
            config=cfg_ppfd,
        )
    )
    assert occ_res.counters.ppfd_target_dim_pct == pytest.approx(65.0)
    assert any(ev.code == "ppfd_sensor_occluded" for ev in occ_res.safety_events)

    # Overlapping sunrise & sunset ramps on ultra-short custom window pick min(sunrise, sunset)
    short_win_sunrise = evaluate_photoperiod_window(
        time(6, 10), lights_on_time=time(6, 0), hours_on=0.5
    )
    short_dec_sunrise = evaluate_light_schedule(
        short_win_sunrise,
        LightScheduleParams(hours_on=0.5, sunrise_ramp_minutes=25.0, sunset_ramp_minutes=25.0),
    )
    assert short_dec_sunrise.reason_key == "sunrise_ramp"
    assert short_dec_sunrise.level_pct == pytest.approx(46.0)

    short_win = evaluate_photoperiod_window(time(6, 20), lights_on_time=time(6, 0), hours_on=0.5)
    short_dec = evaluate_light_schedule(
        short_win,
        LightScheduleParams(hours_on=0.5, sunrise_ramp_minutes=25.0, sunset_ramp_minutes=25.0),
    )
    assert short_dec.reason_key == "sunset_ramp"
    assert short_dec.level_pct == pytest.approx(46.0)

    # 2) Inspection light expiring in dark period & shared power sensor:
    # zero false grow_light_stuck_on, zero false empty_tank, and deduplicated kWh.
    insp_exp = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 10),
            temp_c=20.5,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    15.0,
                    power_w=45.0,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
            inspection_light_until=now,
        )
    )
    assert not any(ev.code == "grow_light_stuck_on" for ev in insp_exp.safety_events)

    shared_acts = (
        ActuatorStateSnapshot(
            "light.led",
            ActuatorRole.GROW_LIGHT,
            False,
            0.0,
            power_w=35.0,
            last_changed_at=now - timedelta(minutes=30),
            power_sensor_id="sensor.tent_strip_w",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "hum.tent",
            ActuatorRole.HUMIDIFIER,
            True,
            power_w=1.0,
            last_changed_at=now - timedelta(minutes=30),
            power_sensor_id="sensor.tent_strip_w",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            True,
            30.0,
            last_changed_at=now - timedelta(minutes=30),
        ),
    )
    shared_res = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            temp_c=20.5,
            rh_pct=50.0,
            actuators=shared_acts,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
            config=ControllerConfig(carbon_filter_installed=False),
        )
    )
    assert not any(ev.code == "grow_light_stuck_on" for ev in shared_res.safety_events)
    assert shared_res.status is not ControllerStatus.FAULT_EMPTY_TANK
    # 35W * (1/6 h) / 1000 = 0.00583 kWh (counted ONCE, not 35W + 1W!) and AKF wear stays 0.0!
    assert shared_res.counters.energy.energy_kwh_current_run == pytest.approx(0.00583, abs=1e-4)
    assert shared_res.counters.energy.lifetime_energy_kwh == pytest.approx(0.00583, abs=1e-4)
    assert shared_res.counters.carbon_filter_wear_hours == 0.0

    # 3) Standby mode reports drying_equilibrium_reached=True & integrates DLI from live PPFD!
    stby_dry = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=60.0,
            counters=PersistentCounters(
                drying_equilibrium_hours=23.95,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert stby_dry.drying_equilibrium_reached is True

    stby_dli = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            phase=GrowthPhase.EARLY_VEG,
            temp_c=24.5,
            rh_pct=62.0,
            ppfd_umol=500.0,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    assert stby_dli.counters.accumulated_dli_mol_m2_d > 0.25

    # 4) Stability score penalizes 38 °C / 78% RH (despite VPD ~1.35 kPa!) & Curing RH deviation
    hot_humid = evaluate_tick(
        make_tick(
            now,
            temp_c=38.0,
            rh_pct=78.0,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=5)),
        )
    )
    assert hot_humid.counters.stability_score_ema < 95.0
    assert hot_humid.counters.run_stability_hours > 0.0

    cure_off = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            phase=GrowthPhase.CURING,
            temp_c=19.0,
            rh_pct=75.0,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=5)),
        )
    )
    assert cure_off.counters.stability_score_ema < 100.0

    # 5) Lung-room arbiter propagates target_room_temp_c and target_room_rh_pct setpoints
    arb_setpoints = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                request_heat=True,
                target_room_temp_c=23.5,
                target_room_rh_pct=56.0,
                max_room_rh_pct=62.0,
            )
        ],
        SharedLungRoomTargets(
            humidifier_id="humidifier.room",
            cooler_id="climate.room",
            heater_id="climate.room",
        ),
    )
    by_id = {c.actuator_id: c for c in arb_setpoints.commands}
    assert by_id["humidifier.room"].level_pct == pytest.approx(56.0)
    assert by_id["climate.room"].level_pct == pytest.approx(23.5)


@pytest.mark.parametrize(
    ("phase", "genetics", "operating_mode", "expect_on"),
    [
        (GrowthPhase.EARLY_FLOWER, GeneticsType.PHOTOPERIOD, OperatingMode.AUTOPILOT, False),
        (GrowthPhase.LATE_FLOWER, GeneticsType.PHOTOPERIOD, OperatingMode.STANDBY, False),
        (GrowthPhase.LATE_VEG, GeneticsType.PHOTOPERIOD, OperatingMode.AUTOPILOT, True),
        (GrowthPhase.EARLY_FLOWER, GeneticsType.AUTOFLOWER, OperatingMode.AUTOPILOT, True),
    ],
)
def test_inspection_light_never_interrupts_photoperiod_flower_dark_period(
    phase: GrowthPhase,
    genetics: GeneticsType,
    operating_mode: OperatingMode,
    expect_on: bool,
) -> None:
    """Inspection light stays off in guarded flowering dark periods but works elsewhere."""
    now = datetime(2026, 6, 15, 23, 0, tzinfo=UTC)
    tick = evaluate_tick(
        make_tick(
            now,
            operating_mode=operating_mode,
            targets=resolve_effective_targets(phase, genetics=genetics, autoflower_hours_on=18.0),
            temp_c=21.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            config=ControllerConfig(lights_on_time=time(1, 0)),
            inspection_light_until=now + timedelta(minutes=10),
        )
    )
    light_cmds = [c for c in tick.commands if c.role is ActuatorRole.GROW_LIGHT]
    assert any(c.turn_on for c in light_cmds) is expect_on
    assert (tick.status is ControllerStatus.INSPECTION_LIGHT) is expect_on


def test_advisor_power_faults_standby_photo_quiet_early_returns_and_dst() -> None:
    """Verify advisor power faults, photo_is_lights_on, quiet-hours early returns, and DST."""
    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)

    # 1) Advisor mode skips power-loss watchdog against un-dispatched advisory commands
    adv_res = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            phase=GrowthPhase.EARLY_VEG,
            temp_c=17.0,
            rh_pct=55.0,
            actuators=(
                ActuatorStateSnapshot(
                    actuator_id="switch.heater",
                    role=ActuatorRole.HEATER,
                    is_on=True,
                    power_w=0.0,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
        )
    )
    assert not any(ev.code.startswith("heater_no_power") for ev in adv_res.safety_events)

    # 2) Standby dark-period inspection sets is_lights_on=True while photoperiod stays dark
    stby_snap = make_tick(
        now,
        local_time=time(2, 0),
        operating_mode=OperatingMode.STANDBY,
        phase=GrowthPhase.EARLY_VEG,
        temp_c=23.0,
        rh_pct=55.0,
        actuators=(
            ActuatorStateSnapshot(
                actuator_id="light.grow",
                role=ActuatorRole.GROW_LIGHT,
                is_on=False,
            ),
        ),
        inspection_light_until=now + timedelta(minutes=5),
        local_dt=datetime.combine(now.date(), time(2, 0), tzinfo=UTC),
    )
    stby_res = evaluate_tick(stby_snap)
    assert stby_res.is_lights_on is True
    from custom_components.kraut_control.coordinator import (
        GrowboxCoordinatorData,
        KrautControlCoordinator,
    )
    from custom_components.kraut_control.sensor import _next_light_transition_attributes

    coord_stub = object.__new__(KrautControlCoordinator)
    coord_stub.data = GrowboxCoordinatorData(
        snapshot=stby_snap,
        result=stby_res,
        room_arbitration=None,
        irrigation_zones={},
        sensor_degraded=False,
        in_startup_grace=False,
    )
    trans_attrs = _next_light_transition_attributes(coord_stub)
    assert trans_attrs["next_state"] == "on"

    # 3) Quiet hours preserved on all_standby & window_open returns; P1 run_hum overrides quiet
    targets_room = SharedLungRoomTargets(
        ventilation_id="select.meltem",
        humidifier_id="switch.room_hum",
    )
    stby_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.STANDBY,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        quiet_hours_active=True,
    )
    assert arbitrate_lung_room((stby_demand,), targets_room).quiet_hours_active is True

    win_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        window_open=True,
        quiet_hours_active=True,
    )
    assert arbitrate_lung_room((win_demand,), targets_room).quiet_hours_active is True

    p1_hum_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.SEEDLING,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        moisture_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_humidify=True,
        quiet_hours_active=True,
        quiet_pause_appliances=True,
    )
    arb_hum = arbitrate_lung_room((p1_hum_demand,), targets_room)
    hum_cmds = {c.actuator_id: c for c in arb_hum.commands}
    assert hum_cmds["switch.room_hum"].turn_on is True

    # 4) DST spring-forward 23h day with hours_on=23.5 skips overlapping off_utc
    tz = ZoneInfo("Europe/Berlin")
    spring_local = datetime(2026, 3, 29, 10, 0, tzinfo=tz)
    _, next_sw, _, _ = evaluate_effective_photoperiod(
        local_time=spring_local.time(),
        base_lights_on_time=time(0, 0),
        shift=None,
        hours_on=23.5,
        local_dt=spring_local,
        now_utc=spring_local.astimezone(UTC),
    )
    expected_next_on = datetime(2026, 3, 30, 0, 0, tzinfo=tz).astimezone(UTC)
    assert next_sw == expected_next_on + timedelta(hours=23.5)


def test_standby_inspection_dark_transition_zero_dim_dli_and_dst_window() -> None:
    """Regression tests for standby inspection, dark transition, zero dim, DLI, and DST edge cases."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # Standby inspection light started before lights-off must schedule wakeup at lights-off
    # and immediately emit P1 turn_on=False once the protected dark period begins!
    pre_dark = datetime(2026, 6, 15, 17, 59, 45, tzinfo=UTC)
    insp_until = datetime(2026, 6, 15, 18, 5, 0, tzinfo=UTC)
    t_before = evaluate_tick(
        make_tick(
            pre_dark,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=insp_until,
        )
    )
    assert t_before.next_wakeup_utc == datetime(2026, 6, 15, 18, 0, 0, tzinfo=UTC)

    at_dark = datetime(2026, 6, 15, 18, 0, 0, tzinfo=UTC)
    t_at_dark = evaluate_tick(
        make_tick(
            at_dark,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=insp_until,
        )
    )
    dark_cmds = [c for c in t_at_dark.commands if c.role is ActuatorRole.GROW_LIGHT]
    assert len(dark_cmds) == 1
    assert dark_cmds[0].turn_on is False
    assert dark_cmds[0].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert dark_cmds[0].reason_key == "dark_period_light_leak_guard"

    # Opening tent door during daytime P0 thermal shutoff must NOT fire flowering dark alert
    day_now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    t_hot_door = evaluate_tick(
        make_tick(
            day_now,
            targets=flower,
            temp_c=44.0,
            rh_pct=45.0,
            contact_open=True,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert not any(ev.code == "flowering_dark_period_door_open" for ev in t_hot_door.safety_events)

    # Dimmer reporting is_on=True with level_pct=0.0 must NOT be coerced to 100.0%
    t_zero_dim_ppfd = evaluate_tick(
        make_tick(
            day_now,
            phase=GrowthPhase.SEEDLING,
            temp_c=24.5,
            rh_pct=66.0,
            ppfd_umol=250.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 0.0),),
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.PPFD_TARGET,
                sunrise_ramp_minutes=0.0,
                sunset_ramp_minutes=0.0,
            ),
        )
    )
    assert t_zero_dim_ppfd.counters.ppfd_target_dim_pct is not None
    assert t_zero_dim_ppfd.counters.ppfd_target_dim_pct < 50.0

    t_zero_dim_adv = evaluate_tick(
        make_tick(
            day_now,
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 0.0),),
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=0.0,
                last_tick_utc=day_now - timedelta(minutes=10),
            ),
            config=ControllerConfig(nominal_ppfd_umol=1000.0),
        )
    )
    assert t_zero_dim_adv.counters.accumulated_dli_mol_m2_d == 0.0

    # Standby with OFF light crossing lights-off must not integrate phantom DLI,
    # and nighttime standby inspection light must evaluate stability against night temp band.
    t_standby_off_cross = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 18, 0, 15, tzinfo=UTC),
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=0.0,
                last_tick_utc=datetime(2026, 6, 15, 17, 59, 45, tzinfo=UTC),
            ),
            config=ControllerConfig(nominal_ppfd_umol=1000.0),
        )
    )
    assert t_standby_off_cross.counters.accumulated_dli_mol_m2_d == 0.0

    night_now = datetime(2026, 6, 15, 2, 0, tzinfo=UTC)
    # Night temp 21.0-22.0 °C, day temp 24.5-25.5 °C
    t_standby_insp_night = evaluate_tick(
        make_tick(
            night_now,
            operating_mode=OperatingMode.STANDBY,
            targets=veg,
            temp_c=21.5,
            rh_pct=62.0,
            inspection_light_until=night_now + timedelta(minutes=5),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert t_standby_insp_night.stability_breakdown is not None
    assert t_standby_insp_night.stability_breakdown.temp_penalty == 0.0

    # Non-finite PPFD must not poison DLI or step PPFD closed-loop;
    # DST spring-forward 23h day with hours_on=23.2 must not trigger false sunset/pre-dark purge.
    assert (
        integrate_dli_step(
            5.0,
            dt_seconds=60.0,
            is_lights_on=True,
            measured_ppfd_umol=math.inf,
            nominal_ppfd_umol=None,
            dim_level_pct=100.0,
        )
        == 5.0
    )
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=18.0)
    dec_inf_ppfd = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            phase_default_pct=55.0,
            measured_ppfd_umol=math.inf,
            target_ppfd_band=veg.target_ppfd_umol,
            current_light_pct=55.0,
            ppfd_target_dim_pct=55.0,
        ),
    )
    assert dec_inf_ppfd.level_pct == pytest.approx(55.0)

    tz = ZoneInfo("Europe/Berlin")
    spring_late = datetime(2026, 3, 29, 23, 50, tzinfo=tz)
    win_spring = evaluate_photoperiod_window(
        spring_late.time(),
        lights_on_time=time(0, 0),
        hours_on=23.2,
        pre_dark_purge_minutes=20.0,
        local_dt=spring_late,
    )
    assert win_spring.is_lights_on is True
    assert win_spring.in_pre_dark_purge is False
    assert win_spring.minutes_until_transition > 60.0


def test_non_finite_temp_power_and_hours_never_unlatch_thermal_shutoff_or_bypass_derating() -> None:
    """NaN/Inf in canopy_temp_c, thresholds, hours_on, or power must never weaken P0/P1 guards."""
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=12.0)

    # 1) NaN / +/-Inf canopy_temp_c must NEVER unlatch P0 thermal shutoff.
    for bad_temp in (math.nan, math.inf, -math.inf):
        dec_latched = evaluate_light_schedule(
            win_mid,
            LightScheduleParams(
                hours_on=12.0,
                canopy_temp_c=bad_temp,
                thermal_shutoff_latched=True,
            ),
        )
        assert dec_latched.turn_on is False
        assert dec_latched.thermal_shutoff_active is True
        assert dec_latched.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # 2) NaN canopy_temp_c must trigger P1 missing-temp derating rather than full power.
    dec_derate = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=12.0,
            canopy_temp_c=math.nan,
            missing_temp_light_cap_pct=70.0,
        ),
    )
    assert dec_derate.turn_on is True
    assert dec_derate.level_pct == pytest.approx(70.0)
    assert dec_derate.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert dec_derate.missing_temp_derating_active is True
    assert dec_derate.reason_key == "missing_temp_light_derating"

    # 3) Non-finite thresholds, hours_on, caps, and inspection dim sanitize cleanly.
    dec_bad_params = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=math.nan,
            canopy_temp_c=24.0,
            thermal_dim_start_c=math.nan,
            thermal_critical_shutoff_c=math.inf,
            thermal_shutoff_recovery_hysteresis_c=math.nan,
            missing_temp_light_cap_pct=math.nan,
            inspection_dim_pct=math.nan,
        ),
    )
    assert dec_bad_params.turn_on is False
    assert (
        evaluate_photoperiod_window(
            time(12, 0), lights_on_time=time(6, 0), hours_on=math.nan
        ).is_lights_on
        is False
    )
    _, nan_next_sw, _, _ = evaluate_effective_photoperiod(
        local_time=time(12, 0),
        base_lights_on_time=time(6, 0),
        shift=None,
        hours_on=math.nan,
        now_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
    )
    assert nan_next_sw is None

    # 4) Non-finite observed_power_w must not emit false stuck-on or no-power faults.
    for bad_w in (math.nan, math.inf, -math.inf):
        assert _evaluate_light_power_fault(scheduled_on=False, observed_power_w=bad_w) == ()
        assert _evaluate_light_power_fault(scheduled_on=True, observed_power_w=bad_w) == ()


def test_light_scheduler_dark_guard_defense_in_depth_and_multi_lamp_wattage_guards() -> None:
    """Scheduler enforces flowering dark guard directly; wattage guards inspect all grow lights."""
    win_dark = evaluate_photoperiod_window(time(22, 0), lights_on_time=time(6, 0), hours_on=12.0)
    win_day = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=12.0)

    # 1) Defense-in-depth: even if caller passes inspection_dim_pct during guarded flowering dark,
    #    the light scheduler itself refuses to switch on the light.
    refused = evaluate_light_schedule(
        win_dark,
        LightScheduleParams(
            hours_on=12.0,
            inspection_dim_pct=35.0,
            dark_period_light_leak_guard=True,
        ),
    )
    assert refused.turn_on is False
    assert refused.level_pct == 0.0
    assert refused.reason_key == "dark_period"

    # Daytime guarded flower and unguarded drying dark still allow inspection light.
    allowed_day = evaluate_light_schedule(
        win_day,
        LightScheduleParams(
            hours_on=12.0,
            inspection_dim_pct=35.0,
            dark_period_light_leak_guard=True,
        ),
    )
    assert allowed_day.turn_on is True
    assert allowed_day.reason_key == "inspection_light_dim"

    allowed_drying = evaluate_light_schedule(
        win_dark,
        LightScheduleParams(
            hours_on=0.0,
            lock_light_off=True,
            inspection_dim_pct=25.0,
            dark_period_light_leak_guard=False,
        ),
    )
    assert allowed_drying.turn_on is True
    assert allowed_drying.reason_key == "inspection_light_dim"

    # 2) Dark-guard helper emits flowering_dark_period_light_on after the 2-minute grace window
    #    and stays quiet within grace.
    evs_in_grace = _evaluate_dark_period_guards(
        is_dark=True,
        dark_period_light_leak_guard=True,
        tent_door_open=False,
        observed_light_on=True,
        minutes_into_period=1.0,
    )
    assert evs_in_grace == ()

    evs_after_grace = _evaluate_dark_period_guards(
        is_dark=True,
        dark_period_light_leak_guard=True,
        tent_door_open=True,
        observed_light_on=True,
        minutes_into_period=3.0,
    )
    assert {ev.code for ev in evs_after_grace} == set(LIGHT_LEAK_EVENT_CODES)

    # 3) Multi-lamp growbox: burnt 2nd lamp during day and stuck 2nd relay during night are caught,
    #    while two burnt lamps emit a single deduplicated grow_light_no_power event.
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    settled = now - timedelta(minutes=10)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER, genetics=GeneticsType.PHOTOPERIOD)
    day_second_burnt = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.grow_1",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=240.0,
                    last_changed_at=settled,
                ),
                ActuatorStateSnapshot(
                    "light.grow_2",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=settled,
                ),
            ),
        )
    )
    assert any(ev.code == "grow_light_no_power" for ev in day_second_burnt.safety_events)

    both_burnt = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.grow_1",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=settled,
                ),
                ActuatorStateSnapshot(
                    "light.grow_2",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=settled,
                ),
            ),
        )
    )
    assert sum(1 for ev in both_burnt.safety_events if ev.code == "grow_light_no_power") == 1

    night_second_stuck = evaluate_tick(
        make_tick(
            now,
            local_time=time(22, 0),
            targets=flower,
            temp_c=20.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.grow_1",
                    ActuatorRole.GROW_LIGHT,
                    False,
                    0.0,
                    power_w=0.0,
                    last_changed_at=settled,
                ),
                ActuatorStateSnapshot(
                    "light.grow_2",
                    ActuatorRole.GROW_LIGHT,
                    False,
                    0.0,
                    power_w=185.0,
                    last_changed_at=settled,
                ),
            ),
        )
    )
    assert any(ev.code == "grow_light_stuck_on" for ev in night_second_stuck.safety_events)


def test_lighting_module_exports_light_leak_codes_and_guard_helper() -> None:
    """Verify engine.lighting is the single source for light guards and LIGHT_LEAK_EVENT_CODES."""
    from custom_components.kraut_control.engine import LIGHT_LEAK_EVENT_CODES as PUBLIC_CODES
    from custom_components.kraut_control.engine.lighting import (
        LIGHT_LEAK_EVENT_CODES,
        append_light_power_and_dark_guards,
    )

    assert PUBLIC_CODES is LIGHT_LEAK_EVENT_CODES
    assert callable(append_light_power_and_dark_guards)


def test_photoperiod_dst_anchors_naive_inputs_purge_bounds_and_dli_edges() -> None:
    """Verify DST gap/fold anchors, naive UTC normalization, purge sanitization, and DLI edges."""
    # 1) Pre-midnight DST spring-forward gap (America/Nuuk 2026-03-28 23:00 -> 2026-03-29 00:00):
    #    at 2026-03-29 00:00-01:00 with lights_on=23:30, yesterday's nonexistent 23:30 springs to
    #    00:30-01:00 (30 min in the future); anchors must preserve anchor_utc <= now_utc < next_on_utc.
    nuuk = ZoneInfo("America/Nuuk")
    nuuk_before = datetime(2026, 3, 29, 0, 0, tzinfo=nuuk)
    now_u, anchor_u, next_u, csd = resolve_local_cycle_anchors(nuuk_before, time(23, 30))
    assert anchor_u <= now_u < next_u
    assert next_u == datetime(2026, 3, 29, 1, 30, tzinfo=UTC)
    assert csd == "2026-03-27"
    win_nuuk = evaluate_photoperiod_window(
        nuuk_before.time(), lights_on_time=time(23, 30), hours_on=12.0, local_dt=nuuk_before
    )
    assert win_nuuk.is_lights_on is False
    assert win_nuuk.minutes_until_transition == pytest.approx(30.0)

    # 2) Fall-back ambiguous hour (Europe/Berlin 2026-10-25 repeats 02:00-03:00):
    #    lights_on=02:30 starts on fold=0 and advances monotonically through fold=1; a fold=1 or
    #    tz-tagged lights_on_time is normalized to fold=0 so it never delays lights-on by 1h.
    berlin = ZoneInfo("Europe/Berlin")
    fall_fold0 = datetime(2026, 10, 25, 2, 45, fold=0, tzinfo=berlin)
    fall_fold1 = datetime(2026, 10, 25, 2, 30, fold=1, tzinfo=berlin)
    win_f0 = evaluate_photoperiod_window(
        fall_fold0.time(),
        lights_on_time=time(2, 30, fold=1, tzinfo=UTC),
        hours_on=12.0,
        local_dt=fall_fold0,
    )
    win_f1 = evaluate_photoperiod_window(
        fall_fold1.time(),
        lights_on_time=time(2, 30),
        hours_on=12.0,
        local_dt=fall_fold1,
    )
    assert win_f0.is_lights_on is True
    assert win_f0.minutes_into_period == pytest.approx(15.0)
    assert win_f1.is_lights_on is True
    assert win_f1.minutes_into_period == pytest.approx(60.0)

    # 3) Naive local_dt in resolve_local_cycle_anchors resolves deterministically as UTC,
    #    and naive vs aware timestamps in is_manual_inspection_light_active never raise TypeError.
    n_now, n_anchor, n_next, n_csd = resolve_local_cycle_anchors(
        datetime(2026, 6, 1, 12, 0), time(6, 0)
    )
    assert n_now == datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    assert n_anchor == datetime(2026, 6, 1, 6, 0, tzinfo=UTC)
    assert n_next == datetime(2026, 6, 2, 6, 0, tzinfo=UTC)
    assert n_csd == "2026-06-01"
    assert (
        is_manual_inspection_light_active(
            inspection_until=datetime(2026, 6, 1, 12, 5),
            now_utc=datetime(2026, 6, 1, 12, 0, tzinfo=UTC),
            operating_mode=OperatingMode.AUTOPILOT,
            dark_period_guard=False,
            photo_is_lights_on=True,
            status=ControllerStatus.OPTIMAL,
        )
        is True
    )

    # 4) Fallback next_transition (local_dt=None) does not truncate 1s early from 3-decimal
    #    rounding, and normalizes naive now_utc to UTC.
    for sec in (1, 10, 31):
        naive_now = datetime(2026, 5, 10, 12, 0, sec)
        _, nxt, _, _ = evaluate_effective_photoperiod(
            local_time=naive_now.time(),
            base_lights_on_time=time(6, 0),
            shift=None,
            hours_on=12.0,
            local_dt=None,
            now_utc=naive_now,
        )
        assert nxt == datetime(2026, 5, 10, 18, 0, 0, tzinfo=UTC)

    # 5) Non-finite or negative pre_dark_purge_minutes never falsely latches in_pre_dark_purge.
    for bad_purge in (math.nan, math.inf, -10.0):
        win_purge = evaluate_photoperiod_window(
            time(12, 0),
            lights_on_time=time(6, 0),
            hours_on=12.0,
            pre_dark_purge_minutes=bad_purge,
        )
        assert win_purge.in_pre_dark_purge is False

    # 6) DLI integration: non-dimmable relay (dim=None), non-finite dim/dt/acc, and overflow guard.
    assert integrate_dli_step(
        1.0,
        dt_seconds=3600.0,
        is_lights_on=True,
        measured_ppfd_umol=None,
        nominal_ppfd_umol=500.0,
        dim_level_pct=None,
    ) == pytest.approx(2.8)
    assert integrate_dli_step(
        1.0,
        dt_seconds=3600.0,
        is_lights_on=True,
        measured_ppfd_umol=None,
        nominal_ppfd_umol=500.0,
        dim_level_pct=math.nan,
    ) == pytest.approx(1.0)
    assert integrate_dli_step(
        math.nan,
        dt_seconds=-5.0,
        is_lights_on=True,
        measured_ppfd_umol=500.0,
        nominal_ppfd_umol=None,
        dim_level_pct=100.0,
    ) == pytest.approx(0.0)
    assert integrate_dli_step(
        2.5,
        dt_seconds=1e20,
        is_lights_on=True,
        measured_ppfd_umol=1e308,
        nominal_ppfd_umol=None,
        dim_level_pct=100.0,
    ) == pytest.approx(2.5)


def test_lighting_sanitizes_non_finite_caps_ramps_bounds_and_ppfd_state() -> None:
    """Non-finite light caps, ramps, bounds, and PPFD state never weaken P1 or jump to 100%."""
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=12.0)
    win_dark = evaluate_photoperiod_window(time(22, 0), lights_on_time=time(6, 0), hours_on=12.0)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Non-finite missing_temp_light_cap_pct falls back to default 70% P1 derating.
    for bad_cap in (math.nan, math.inf, -math.inf):
        dec_cap = evaluate_light_schedule(
            win_mid,
            LightScheduleParams(
                hours_on=12.0,
                canopy_temp_c=None,
                missing_temp_light_cap_pct=bad_cap,
            ),
        )
        assert dec_cap.turn_on is True
        assert dec_cap.level_pct == pytest.approx(70.0)
        assert dec_cap.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
        assert dec_cap.missing_temp_derating_active is True
        assert dec_cap.reason_key == "missing_temp_light_derating"

    # 2) Non-finite ppfd_target_dim_pct / current_light_pct fall back to phase_default_pct (not 100%).
    for bad_pct in (math.nan, math.inf, -math.inf):
        dec_ppfd = evaluate_light_schedule(
            win_mid,
            LightScheduleParams(
                hours_on=12.0,
                intensity_mode=LightIntensityMode.PPFD_TARGET,
                phase_default_pct=45.0,
                measured_ppfd_umol=None,
                target_ppfd_band=veg.target_ppfd_umol,
                current_light_pct=bad_pct,
                ppfd_target_dim_pct=bad_pct,
            ),
        )
        assert dec_ppfd.level_pct == pytest.approx(45.0)
        assert dec_ppfd.ppfd_target_dim_pct == pytest.approx(45.0)

        dec_dark_ppfd = evaluate_light_schedule(
            win_dark,
            LightScheduleParams(
                hours_on=12.0,
                intensity_mode=LightIntensityMode.PPFD_TARGET,
                ppfd_target_dim_pct=bad_pct,
            ),
        )
        assert dec_dark_ppfd.ppfd_target_dim_pct is None

    # 3) Infinite ramp minutes, non-finite dim bounds, and infinite phase preset sanitize safely.
    dec_sanitized = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=12.0,
            min_dim_percent=math.inf,
            max_dim_percent=math.nan,
            sunrise_ramp_minutes=math.inf,
            sunset_ramp_minutes=math.inf,
        ),
    )
    assert dec_sanitized.turn_on is True
    assert dec_sanitized.level_pct == pytest.approx(100.0)
    assert dec_sanitized.reason_key == "photoperiod_day"

    dec_inf_preset = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=12.0,
            intensity_mode=LightIntensityMode.PHASE_PRESET,
            phase_default_pct=math.inf,
            max_dim_percent=70.0,
        ),
    )
    assert dec_inf_preset.level_pct == pytest.approx(70.0)
    assert dec_inf_preset.limit is not None
    assert dec_inf_preset.limit.kind == "light_max"
    assert dec_inf_preset.limit.unconstrained_pct == pytest.approx(100.0)

    # 4) Guarded dark inspection refuses turn-on even with hours_on=0 and an inconsistent window.
    refused_inconsistent = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=0.0,
            inspection_dim_pct=25.0,
            dark_period_light_leak_guard=True,
        ),
    )
    assert refused_inconsistent.turn_on is False
    assert refused_inconsistent.reason_key == "dark_period"


def test_inverted_dim_bounds_ramp_overlap_preset_min_dim_and_thermal_below_ramp() -> None:
    """Verify min_dim > max_dim handling, equal-bound ramp overlap, preset min_dim, and ramp<cap."""
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)

    # 1) Inverted min_dim > max_dim clamps hard_ceiling to floor and still selects sunset_ramp
    #    on overlapping short-day ramps when closer to lights-off.
    short_win = evaluate_photoperiod_window(time(6, 20), lights_on_time=time(6, 0), hours_on=0.5)
    dec_inv = evaluate_light_schedule(
        short_win,
        LightScheduleParams(
            hours_on=0.5,
            min_dim_percent=45.0,
            max_dim_percent=20.0,
            sunrise_ramp_minutes=25.0,
            sunset_ramp_minutes=25.0,
        ),
    )
    assert dec_inv.turn_on is True
    assert dec_inv.level_pct == pytest.approx(45.0)
    assert dec_inv.reason_key == "sunset_ramp"
    assert dec_inv.limit is not None
    assert dec_inv.limit.kind == "light_min_dim"
    assert dec_inv.limit.unconstrained_pct == pytest.approx(18.0)

    # 2) PHASE_PRESET lifted by min_dim_percent reports light_min_dim and ppfd_out_of_band accurately.
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=18.0)
    dec_preset_min = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PHASE_PRESET,
            phase_default_pct=35.0,
            min_dim_percent=50.0,
            measured_ppfd_umol=500.0,
            target_ppfd_band=seedling.target_ppfd_umol,
        ),
    )
    assert dec_preset_min.level_pct == pytest.approx(50.0)
    assert dec_preset_min.limit is not None
    assert dec_preset_min.limit.kind == "light_min_dim"
    assert dec_preset_min.limit.unconstrained_pct == pytest.approx(35.0)
    assert dec_preset_min.ppfd_out_of_band is True

    # 3) Mild overheating during early sunrise ramp: thermal cap (92.5%) never raises ramp (28%).
    win_early = evaluate_photoperiod_window(time(6, 4), lights_on_time=time(6, 0), hours_on=12.0)
    dec_ramp_under_cap = evaluate_light_schedule(
        win_early,
        LightScheduleParams(
            hours_on=12.0,
            canopy_temp_c=32.0,
            min_dim_percent=10.0,
            sunrise_ramp_minutes=20.0,
        ),
    )
    assert dec_ramp_under_cap.turn_on is True
    assert dec_ramp_under_cap.level_pct == pytest.approx(28.0)
    assert dec_ramp_under_cap.reason_key == "sunrise_ramp"
    assert dec_ramp_under_cap.thermal_dimming_active is False


def test_light_power_and_dark_guards_fail_closed_and_handle_thermal_transitions() -> None:
    """Verify non-finite guard inputs, welded relay under thermal latch, recovery, and clock skew."""
    # 1) Non-finite or negative minutes_into_period fails closed and emits light-leak alert.
    for bad_mins in (math.nan, -math.inf, -1.0):
        evs = _evaluate_dark_period_guards(
            is_dark=True,
            dark_period_light_leak_guard=True,
            tent_door_open=False,
            observed_light_on=True,
            minutes_into_period=bad_mins,
        )
        assert [ev.code for ev in evs] == ["flowering_dark_period_light_on"]

    # 2) Non-finite wattage thresholds fall back to defaults rather than disabling power watchdogs.
    assert [
        ev.code
        for ev in _evaluate_light_power_fault(
            scheduled_on=True,
            observed_power_w=0.0,
            lamp_fault_min_watts=math.nan,
        )
    ] == ["grow_light_no_power"]
    assert [
        ev.code
        for ev in _evaluate_light_power_fault(
            scheduled_on=False,
            observed_power_w=120.0,
            ghost_power_max_watts=math.nan,
        )
    ] == ["grow_light_stuck_on"]

    # 3) Thermal shutoff lifecycle: trip suppresses false stuck-on, sustained welded relay while
    #    latched catches grow_light_stuck_on, and recovery suppresses false grow_light_no_power.
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    settled = now - timedelta(minutes=10)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER, genetics=GeneticsType.PHOTOPERIOD)

    trip_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=44.0,
            rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=280.0,
                    last_changed_at=settled,
                ),
            ),
        )
    )
    assert trip_res.counters.thermal_shutoff_latched is True
    assert not any(ev.code == "grow_light_stuck_on" for ev in trip_res.safety_events)

    welded_res = evaluate_tick(
        make_tick(
            now + timedelta(minutes=2),
            targets=flower,
            temp_c=44.0,
            rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=280.0,
                    last_changed_at=settled,
                ),
            ),
            counters=trip_res.counters,
        )
    )
    assert any(ev.code == "grow_light_stuck_on" for ev in welded_res.safety_events)

    recover_res = evaluate_tick(
        make_tick(
            now + timedelta(minutes=15),
            targets=flower,
            temp_c=39.0,
            rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    False,
                    0.0,
                    power_w=0.0,
                    last_changed_at=now,
                ),
            ),
            counters=trip_res.counters,
        )
    )
    assert recover_res.counters.thermal_shutoff_latched is False
    assert not any(ev.code == "grow_light_no_power" for ev in recover_res.safety_events)

    # 4) Backward clock step (future naive last_changed_at) never silences stuck-relay detection
    #    or raises TypeError against UTC-aware now_utc.
    naive_future = datetime(2026, 6, 15, 22, 0, 30)
    skew_res = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 22, 0, 0, tzinfo=UTC),
            local_time=time(22, 0),
            targets=flower,
            temp_c=20.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    False,
                    0.0,
                    power_w=180.0,
                    last_changed_at=naive_future,
                ),
            ),
        )
    )
    assert any(ev.code == "grow_light_stuck_on" for ev in skew_res.safety_events)


def test_light_limits_ramp_near_ceiling_ppfd_bounds_and_occlusion_threshold() -> None:
    """Verify light LimitInfo branches across ramps, PPFD bounds, manual mode, and occlusion."""
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)
    band = seedling.target_ppfd_umol
    assert band is not None
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=18.0)

    # 1) Ramp near top (delta 0.5% < DEFAULT_LIMIT_MIN_DELTA_PCT=1.0%) emits no limit badge.
    win_late_sunrise = evaluate_photoperiod_window(
        time(6, 19), lights_on_time=time(6, 0), hours_on=18.0
    )
    dec_near_top = evaluate_light_schedule(
        win_late_sunrise,
        LightScheduleParams(hours_on=18.0, min_dim_percent=10.0, sunrise_ramp_minutes=20.0),
    )
    assert dec_near_top.level_pct == pytest.approx(95.5)
    assert dec_near_top.reason_key == "sunrise_ramp"
    assert dec_near_top.limit is None
    assert dec_near_top.ppfd_out_of_band is False

    # 2) PPFD_TARGET clamped at min_dim with excess PPFD reports light_min_dim & out-of-band.
    dec_ppfd_min = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            min_dim_percent=15.0,
            measured_ppfd_umol=band.high + 100.0,
            target_ppfd_band=band,
            current_light_pct=15.0,
            ppfd_target_dim_pct=15.0,
        ),
    )
    assert dec_ppfd_min.level_pct == pytest.approx(15.0)
    assert dec_ppfd_min.limit == LimitInfo("light_min_dim", 0.0, 15.0)
    assert dec_ppfd_min.ppfd_out_of_band is True

    # 3) PPFD_TARGET clamped at max_dim < 100% with low PPFD reports light_max & out-of-band.
    dec_ppfd_max = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            max_dim_percent=85.0,
            measured_ppfd_umol=band.low - 100.0,
            target_ppfd_band=band,
            current_light_pct=85.0,
            ppfd_target_dim_pct=85.0,
        ),
    )
    assert dec_ppfd_max.level_pct == pytest.approx(85.0)
    assert dec_ppfd_max.limit == LimitInfo("light_max", 100.0, 85.0)
    assert dec_ppfd_max.ppfd_out_of_band is True

    # 4) MANUAL_PERCENT reports light_max when low PPFD hits max_dim, never light_min_dim.
    dec_manual_min = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.MANUAL_PERCENT,
            min_dim_percent=15.0,
            max_dim_percent=15.0,
            measured_ppfd_umol=band.high + 100.0,
            target_ppfd_band=band,
        ),
    )
    assert dec_manual_min.limit is None
    assert dec_manual_min.ppfd_out_of_band is False

    dec_manual_max = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.MANUAL_PERCENT,
            max_dim_percent=85.0,
            measured_ppfd_umol=band.low - 100.0,
            target_ppfd_band=band,
        ),
    )
    assert dec_manual_max.limit == LimitInfo("light_max", 100.0, 85.0)
    assert dec_manual_max.ppfd_out_of_band is True

    # 5) Negative PPFD freezes loop without raising occlusion; 10.1 µmol/m²/s clears occlusion.
    dec_neg_ppfd = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            measured_ppfd_umol=-5.0,
            target_ppfd_band=band,
            current_light_pct=50.0,
            ppfd_target_dim_pct=50.0,
        ),
    )
    assert dec_neg_ppfd.level_pct == pytest.approx(50.0)
    assert dec_neg_ppfd.ppfd_occluded is False
    assert dec_neg_ppfd.limit is None

    dec_above_occ = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            measured_ppfd_umol=10.1,
            target_ppfd_band=band,
            current_light_pct=50.0,
            ppfd_target_dim_pct=50.0,
        ),
    )
    assert dec_above_occ.ppfd_occluded is False
    assert dec_above_occ.level_pct > 50.0


def test_missing_temp_derating_preserves_lower_levels_and_freezes_ppfd_loop() -> None:
    """Missing-temp derating never lifts lower levels and freezes PPFD windup while blind."""
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)
    band = seedling.target_ppfd_umol
    assert band is not None
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=18.0)

    # 1) PHASE_PRESET below cap (35% < 70%) keeps 35% at P3 while flagging derating active.
    dec_preset = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            canopy_temp_c=None,
            intensity_mode=LightIntensityMode.PHASE_PRESET,
            phase_default_pct=35.0,
            missing_temp_light_cap_pct=70.0,
        ),
    )
    assert dec_preset.turn_on is True
    assert dec_preset.level_pct == pytest.approx(35.0)
    assert dec_preset.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dec_preset.reason_key == "phase_light_preset"
    assert dec_preset.missing_temp_derating_active is True

    # 2) Sunrise ramp below cap (28% < 70%) stays on ramp at P3 and never jumps to 70%.
    win_early = evaluate_photoperiod_window(time(6, 4), lights_on_time=time(6, 0), hours_on=18.0)
    dec_ramp = evaluate_light_schedule(
        win_early,
        LightScheduleParams(
            hours_on=18.0,
            canopy_temp_c=None,
            min_dim_percent=10.0,
            sunrise_ramp_minutes=20.0,
            missing_temp_light_cap_pct=70.0,
        ),
    )
    assert dec_ramp.level_pct == pytest.approx(28.0)
    assert dec_ramp.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dec_ramp.reason_key == "sunrise_ramp"
    assert dec_ramp.missing_temp_derating_active is True

    # 3) PPFD_TARGET freezes ppfd_target_dim_pct both above and below missing_temp_light_cap_pct.
    dec_ppfd_capped = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            canopy_temp_c=None,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            measured_ppfd_umol=50.0,
            target_ppfd_band=band,
            current_light_pct=80.0,
            ppfd_target_dim_pct=80.0,
            missing_temp_light_cap_pct=70.0,
        ),
    )
    assert dec_ppfd_capped.level_pct == pytest.approx(70.0)
    assert dec_ppfd_capped.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert dec_ppfd_capped.reason_key == "missing_temp_light_derating"
    assert dec_ppfd_capped.missing_temp_derating_active is True
    assert dec_ppfd_capped.ppfd_target_dim_pct == pytest.approx(80.0)

    dec_ppfd_under = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            canopy_temp_c=None,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            measured_ppfd_umol=50.0,
            target_ppfd_band=band,
            current_light_pct=50.0,
            ppfd_target_dim_pct=50.0,
            missing_temp_light_cap_pct=70.0,
        ),
    )
    assert dec_ppfd_under.level_pct == pytest.approx(50.0)
    assert dec_ppfd_under.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dec_ppfd_under.reason_key == "ppfd_closed_loop"
    assert dec_ppfd_under.missing_temp_derating_active is True
    assert dec_ppfd_under.ppfd_target_dim_pct == pytest.approx(50.0)

    # 4) suppress_missing_temp_derating=True skips P1 derating yet still freezes PPFD loop
    #    and preserves P0 thermal_shutoff_latched unconditionally.
    dec_suppressed = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            canopy_temp_c=None,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            measured_ppfd_umol=50.0,
            target_ppfd_band=band,
            current_light_pct=85.0,
            ppfd_target_dim_pct=85.0,
            missing_temp_light_cap_pct=70.0,
            suppress_missing_temp_derating=True,
        ),
    )
    assert dec_suppressed.turn_on is True
    assert dec_suppressed.level_pct == pytest.approx(85.0)
    assert dec_suppressed.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dec_suppressed.reason_key == "ppfd_closed_loop"
    assert dec_suppressed.missing_temp_derating_active is False
    assert dec_suppressed.ppfd_target_dim_pct == pytest.approx(85.0)

    dec_p0_latched = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=18.0,
            canopy_temp_c=None,
            thermal_shutoff_latched=True,
            missing_temp_light_cap_pct=70.0,
            suppress_missing_temp_derating=True,
        ),
    )
    assert dec_p0_latched.turn_on is False
    assert dec_p0_latched.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert dec_p0_latched.thermal_shutoff_active is True


def test_thermal_shutoff_hysteresis_and_ppfd_target_dark_vs_lock_persistence() -> None:
    """Verify P0 thermal hysteresis boundaries and PPFD target persistence across dark vs lock."""
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=12.0)
    win_dark = evaluate_photoperiod_window(time(22, 0), lights_on_time=time(6, 0), hours_on=12.0)

    # Unlatched at 42.9 °C dims (P1); at 43.0 °C trips P0 shutoff.
    dec_pre_trip = evaluate_light_schedule(
        win_mid, LightScheduleParams(hours_on=12.0, canopy_temp_c=42.9)
    )
    assert dec_pre_trip.turn_on is True
    assert dec_pre_trip.thermal_dimming_active is True
    assert dec_pre_trip.thermal_shutoff_active is False

    dec_trip = evaluate_light_schedule(
        win_mid, LightScheduleParams(hours_on=12.0, canopy_temp_c=43.0)
    )
    assert dec_trip.turn_on is False
    assert dec_trip.thermal_shutoff_active is True
    assert dec_trip.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # Latched stays cut off at 41.5 °C and exact 40.0 °C recovery threshold (preserving PPFD target).
    for latched_temp in (41.5, 40.0):
        dec_latched = evaluate_light_schedule(
            win_mid,
            LightScheduleParams(
                hours_on=12.0,
                canopy_temp_c=latched_temp,
                thermal_shutoff_latched=True,
                intensity_mode=LightIntensityMode.PPFD_TARGET,
                ppfd_target_dim_pct=62.5,
            ),
        )
        assert dec_latched.turn_on is False
        assert dec_latched.thermal_shutoff_active is True
        assert dec_latched.ppfd_target_dim_pct == pytest.approx(62.5)

    # Strictly below 40.0 °C (39.9 °C) clears P0 latch and resumes under P1 thermal dimming.
    dec_cleared = evaluate_light_schedule(
        win_mid,
        LightScheduleParams(
            hours_on=12.0,
            canopy_temp_c=39.9,
            thermal_shutoff_latched=True,
        ),
    )
    assert dec_cleared.turn_on is True
    assert dec_cleared.thermal_shutoff_active is False
    assert dec_cleared.thermal_dimming_active is True
    assert dec_cleared.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # Normal dark period preserves learned PPFD target; drying/curing lock clears it.
    dec_night = evaluate_light_schedule(
        win_dark,
        LightScheduleParams(
            hours_on=12.0,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            ppfd_target_dim_pct=62.5,
        ),
    )
    assert dec_night.turn_on is False
    assert dec_night.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dec_night.reason_key == "dark_period"
    assert dec_night.ppfd_target_dim_pct == pytest.approx(62.5)

    dec_locked = evaluate_light_schedule(
        win_dark,
        LightScheduleParams(
            hours_on=12.0,
            lock_light_off=True,
            intensity_mode=LightIntensityMode.PPFD_TARGET,
            ppfd_target_dim_pct=62.5,
        ),
    )
    assert dec_locked.turn_on is False
    assert dec_locked.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert dec_locked.reason_key == "drying_light_locked"
    assert dec_locked.ppfd_target_dim_pct is None


def test_dimmed_wattage_fault_scaling_and_power_guard_settle_and_hold_rules() -> None:
    """Verify dimmed wattage scaling, exact power thresholds, settle delay, and held-light skips."""
    # 1) Dimmed wattage floor scales proportionally down to 1.5 W to prevent false ramp alarms.
    assert (
        _evaluate_light_power_fault(
            scheduled_on=True,
            observed_power_w=1.5,
            target_level_pct=10.0,
            lamp_fault_min_watts=5.0,
        )
        == ()
    )
    assert [
        ev.code
        for ev in _evaluate_light_power_fault(
            scheduled_on=True,
            observed_power_w=1.4,
            target_level_pct=10.0,
            lamp_fault_min_watts=5.0,
        )
    ] == ["grow_light_no_power"]

    assert (
        _evaluate_light_power_fault(
            scheduled_on=True,
            observed_power_w=2.5,
            target_level_pct=50.0,
            lamp_fault_min_watts=5.0,
        )
        == ()
    )
    assert [
        ev.code
        for ev in _evaluate_light_power_fault(
            scheduled_on=True,
            observed_power_w=2.4,
            target_level_pct=50.0,
            lamp_fault_min_watts=5.0,
        )
    ] == ["grow_light_no_power"]

    # Exact ghost-power boundary (3.0 W ok, 3.1 W stuck-on); shared sensor suppresses stuck-on
    # at night yet still catches zero wattage when scheduled ON.
    assert (
        _evaluate_light_power_fault(
            scheduled_on=False,
            observed_power_w=3.0,
            ghost_power_max_watts=3.0,
        )
        == ()
    )
    assert [
        ev.code
        for ev in _evaluate_light_power_fault(
            scheduled_on=False,
            observed_power_w=3.1,
            ghost_power_max_watts=3.0,
        )
    ] == ["grow_light_stuck_on"]
    assert [
        ev.code
        for ev in _evaluate_light_power_fault(
            scheduled_on=True,
            observed_power_w=0.0,
            power_sensor_shared=True,
        )
    ] == ["grow_light_no_power"]

    # 2) Dark-period guard boundaries: 1.999m quiet, 2.0m & None alert, maintenance suppresses both.
    assert (
        _evaluate_dark_period_guards(
            is_dark=True,
            dark_period_light_leak_guard=True,
            tent_door_open=False,
            observed_light_on=True,
            minutes_into_period=1.999,
        )
        == ()
    )
    for mins in (2.0, None):
        assert [
            ev.code
            for ev in _evaluate_dark_period_guards(
                is_dark=True,
                dark_period_light_leak_guard=True,
                tent_door_open=False,
                observed_light_on=True,
                minutes_into_period=mins,
            )
        ] == ["flowering_dark_period_light_on"]
    assert (
        _evaluate_dark_period_guards(
            is_dark=True,
            dark_period_light_leak_guard=True,
            tent_door_open=True,
            maintenance_pause_active=True,
            observed_light_on=True,
            minutes_into_period=10.0,
        )
        == ()
    )

    # 3) Settle delay (120s) and held-actuator exclusions in multi-lamp growbox ticks.
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER, genetics=GeneticsType.PHOTOPERIOD)

    settling_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=now - timedelta(seconds=60),
                ),
            ),
        )
    )
    assert not any(ev.code == "grow_light_no_power" for ev in settling_res.safety_events)

    settled_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=now - timedelta(seconds=120),
                ),
            ),
        )
    )
    assert any(ev.code == "grow_light_no_power" for ev in settled_res.safety_events)

    held_suppressed_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.held",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=now - timedelta(minutes=10),
                    manual_hold_until=now + timedelta(minutes=15),
                ),
                ActuatorStateSnapshot(
                    "light.healthy",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=240.0,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
        )
    )
    assert not any(ev.code == "grow_light_no_power" for ev in held_suppressed_res.safety_events)

    held_does_not_mask_sibling_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.held",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=now - timedelta(minutes=10),
                    manual_hold_until=now + timedelta(minutes=15),
                ),
                ActuatorStateSnapshot(
                    "light.burnt",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
        )
    )
    assert any(
        ev.code == "grow_light_no_power" for ev in held_does_not_mask_sibling_res.safety_events
    )


def test_evaluate_effective_photoperiod_dst_wrap_and_continuous_modes() -> None:
    """Verify DST-safe transitions, overnight wrap, 0/24, 24/0, and local_dt=None fallback."""
    berlin = ZoneInfo("Europe/Berlin")

    local_day = datetime(2026, 5, 10, 14, 30, tzinfo=berlin)
    _, next_off, _, _ = evaluate_effective_photoperiod(
        local_time=local_day.time(),
        base_lights_on_time=time(10, 0),
        shift=None,
        hours_on=12.0,
        local_dt=local_day,
        now_utc=local_day.astimezone(UTC),
    )
    assert next_off is not None
    assert next_off.astimezone(berlin) == datetime(2026, 5, 10, 22, 0, tzinfo=berlin)

    # Overnight wrap 20:00-08:00 evaluated at 02:00 -> next switch is 08:00 same day.
    local_wrap_lit = datetime(2026, 7, 15, 2, 0, tzinfo=berlin)
    _, next_wrap_off, _, _ = evaluate_effective_photoperiod(
        local_time=local_wrap_lit.time(),
        base_lights_on_time=time(20, 0),
        shift=None,
        hours_on=12.0,
        local_dt=local_wrap_lit,
        now_utc=local_wrap_lit.astimezone(UTC),
    )
    assert next_wrap_off is not None
    assert next_wrap_off.astimezone(berlin) == datetime(2026, 7, 15, 8, 0, tzinfo=berlin)

    # Overnight wrap evaluated during dark period at 14:00 -> next switch is 20:00 same day.
    local_wrap_dark = datetime(2026, 7, 15, 14, 0, tzinfo=berlin)
    _, next_wrap_on, _, _ = evaluate_effective_photoperiod(
        local_time=local_wrap_dark.time(),
        base_lights_on_time=time(20, 0),
        shift=None,
        hours_on=12.0,
        local_dt=local_wrap_dark,
        now_utc=local_wrap_dark.astimezone(UTC),
    )
    assert next_wrap_on is not None
    assert next_wrap_on.astimezone(berlin) == datetime(2026, 7, 15, 20, 0, tzinfo=berlin)

    # Spring-forward DST night in Europe/Berlin (2026-03-29: 02:00 jumps to 03:00).
    # Lights turn on at 20:00 on 2026-03-28 for 12 real hours -> off at 09:00 CEST (UTC+2).
    dst_night = datetime(2026, 3, 28, 23, 0, tzinfo=berlin)
    _, next_dst_off, _, _ = evaluate_effective_photoperiod(
        local_time=dst_night.time(),
        base_lights_on_time=time(20, 0),
        shift=None,
        hours_on=12.0,
        local_dt=dst_night,
        now_utc=dst_night.astimezone(UTC),
    )
    assert next_dst_off is not None
    assert (next_dst_off - dst_night.astimezone(UTC)) == timedelta(hours=9)
    assert next_dst_off.astimezone(berlin).hour == 9

    # Continuous dark (0/24 or lock_light_off) and continuous light (24/0) return None.
    for hours_on, lock_light_off in ((0.0, False), (12.0, True), (24.0, False)):
        _, transition, _, _ = evaluate_effective_photoperiod(
            local_time=local_day.time(),
            base_lights_on_time=time(6, 0),
            shift=None,
            hours_on=hours_on,
            lock_light_off=lock_light_off,
            local_dt=local_day,
            now_utc=local_day.astimezone(UTC),
        )
        assert transition is None

    # Fallback without local_dt uses local_time + now_utc cleanly.
    fallback_now = datetime(2026, 5, 10, 12, 0, tzinfo=UTC)
    _, fallback_next, _, _ = evaluate_effective_photoperiod(
        local_time=time(12, 0),
        base_lights_on_time=time(6, 0),
        shift=None,
        hours_on=18.0,
        local_dt=None,
        now_utc=fallback_now,
    )
    assert fallback_next == datetime(2026, 5, 11, 0, 0, tzinfo=UTC)
