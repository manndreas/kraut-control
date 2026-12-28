"""Unit and integration tests for Live Action Hints."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Any
from unittest.mock import MagicMock

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.condition import ConditionConfig
from homeassistant.helpers.trigger import TriggerConfig

from custom_components.kraut_control.advisors.setup import evaluate_setup_advisor
from custom_components.kraut_control.condition import ActionHintActiveCondition
from custom_components.kraut_control.const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_OUTDOOR_WEATHER_ENTITY,
    DEFAULT_ACTION_HINT_EFFECTIVENESS_WINDOW_SECONDS,
    DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
    DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS,
    DOMAIN,
    STORAGE_MINOR_VERSION,
)
from custom_components.kraut_control.coordinator.formatting import format_action_hint
from custom_components.kraut_control.engine import (
    ActionHintState,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    GrowthPhase,
    IrrigationHintZone,
    LungRoomAssistContext,
    OperatingMode,
    PersistentCounters,
    RoleLoadCounters,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    apply_action_hint_snooze,
    apply_irrigation_action_hints,
    arbitrate_lung_room,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.action_hints import count_climate_action_hints
from custom_components.kraut_control.engine.models import UnmetDemandCounters
from custom_components.kraut_control.frontend.const import WS_TYPE_SNOOZE_ACTION_HINT
from custom_components.kraut_control.frontend.widgets import build_growbox_overview_response
from custom_components.kraut_control.frontend.ws_api import _ws_handle_snooze_action_hint
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.runs.lifecycle import (
    apply_finish_run,
    apply_phase_change,
    apply_start_new_run,
)
from custom_components.kraut_control.trigger import ActionHintActiveTrigger
from tools.simulate_climate import run_simulation

from ._helpers import make_growbox_entry, make_tick, status_entity_id


def _snap(
    *,
    now: datetime,
    local_time: time = time(12, 0),
    phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    mode: OperatingMode = OperatingMode.AUTOPILOT,
    tent_temp: float | None = 25.0,
    thermal_temp: float | None = None,
    tent_rh: float | None = 50.0,
    tent_door_open: bool = False,
    lung_temp: float | None = 25.0,
    lung_rh: float | None = 50.0,
    window_open: bool = False,
    window_configured: bool = True,
    outdoor_temp: float | None = None,
    outdoor_rh: float | None = None,
    actuators: tuple[ActuatorStateSnapshot, ...] = (),
    counters: PersistentCounters | None = None,
    config: ControllerConfig | None = None,
    maintenance_pause_until: datetime | None = None,
) -> TickSnapshot:
    eff_cfg = config or ControllerConfig(lights_on_time=time(6, 0))
    targets = resolve_effective_targets(
        phase, carbon_filter_installed=eff_cfg.carbon_filter_installed
    )
    lung = (
        ZoneEnvironment(
            zone=ZoneKind.LUNG_ROOM,
            temperature_c=lung_temp,
            relative_humidity_pct=lung_rh,
            contact_open=window_open,
            contact_open_since_utc=(now - timedelta(minutes=5)) if window_open else None,
            contact_configured=window_configured,
        )
        if (lung_temp is not None or lung_rh is not None or window_open)
        else None
    )
    outdoor = (
        ZoneEnvironment(
            zone=ZoneKind.OUTDOOR,
            temperature_c=outdoor_temp,
            relative_humidity_pct=outdoor_rh,
        )
        if (outdoor_temp is not None or outdoor_rh is not None)
        else None
    )
    return make_tick(
        now,
        local_time=local_time,
        operating_mode=mode,
        targets=targets,
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=tent_temp,
            thermal_temperature_c=thermal_temp,
            relative_humidity_pct=tent_rh,
            contact_open=tent_door_open,
            contact_open_since_utc=(now - timedelta(minutes=2)) if tent_door_open else None,
            contact_configured=tent_door_open,
        ),
        lung_room=lung,
        outdoor=outdoor,
        actuators=actuators,
        counters=counters or PersistentCounters(last_tick_utc=now - timedelta(seconds=300)),
        config=eff_cfg,
        maintenance_pause_until=maintenance_pause_until,
    )


def _run_ticks(
    make_snap: Any,
    *,
    start: datetime,
    ticks: int,
    step_seconds: int = 300,
) -> tuple[Any, PersistentCounters]:
    counters = PersistentCounters(last_tick_utc=start - timedelta(seconds=step_seconds))
    res = None
    now = start
    for _ in range(ticks):
        snap = make_snap(now=now, counters=counters)
        res = evaluate_tick(snap)
        counters = res.counters
        now += timedelta(seconds=step_seconds)
    assert res is not None
    return res, counters


def test_open_window_cool_persistence_benefit_and_conditional_phrasing() -> None:
    """open_window_cool requires 10 min continuous precondition, reports outdoor delta, and handles missing window contact."""
    start = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)

    # First 5-min tick: pending < 600s -> no hint yet
    res1, counters = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=28.0,
            lung_rh=45.0,
            window_configured=False,
            outdoor_temp=19.0,
            outdoor_rh=50.0,
            counters=counters,
        ),
        start=start,
        ticks=1,
        step_seconds=300,
    )
    assert res1.action_hints == ()
    assert dict(counters.action_hints.pending_seconds)["open_window_cool"] == 300.0

    # Second 5-min tick (600s total) -> hint activates with outdoor temp delta & conditional phrasing
    res2 = evaluate_tick(
        _snap(
            now=start + timedelta(seconds=300),
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=28.0,
            lung_rh=45.0,
            window_configured=False,
            outdoor_temp=19.0,
            outdoor_rh=50.0,
            counters=counters,
        )
    )
    assert len(res2.action_hints) == 1
    hint = res2.action_hints[0]
    assert hint.code == "open_window_cool"
    assert hint.severity == "warning"
    assert hint.expected_benefit_key == "outdoor_temp_delta_c"
    assert hint.expected_delta == 9.0
    assert hint.window_contact_known is False
    assert dict(res2.counters.action_hints.counts)["open_window_cool"] == 1

    formatted_en = format_action_hint(hint, lang="en")
    formatted_de = format_action_hint(hint, lang="de")
    assert "If the window is still closed" in formatted_en["detail"]
    assert "9.0 °C cooler" in formatted_en["expected_benefit"]
    assert "Falls das Fenster noch geschlossen ist" in formatted_de["detail"]
    assert "9,0\u00a0°C kühler" in formatted_de["expected_benefit"]


def test_open_window_dry_quiet_hours_and_urgent_mold_override() -> None:
    """open_window_dry respects Lung-Room quiet hours for mild excess but overrides on mold risk."""
    start = datetime(2026, 7, 1, 23, 0, tzinfo=UTC)
    quiet_cfg = ControllerConfig(
        lights_on_time=time(6, 0),
        carbon_filter_installed=False,
        lung_room_quiet_hours_enabled=True,
        lung_room_quiet_hours_start=time(22, 0),
        lung_room_quiet_hours_end=time(7, 0),
    )

    # Non-mold RH excess in-band (Late Veg 25 C / 64.5% RH -> below 65% mold ceiling)
    # Without quiet hours: fires as info; with quiet hours: suppressed!
    no_quiet_cfg = ControllerConfig(
        lights_on_time=time(6, 0),
        carbon_filter_installed=False,
        lung_room_quiet_hours_enabled=False,
    )
    res_no_quiet, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(23, 0),
            phase=GrowthPhase.LATE_VEG,
            tent_temp=25.0,
            tent_rh=64.5,
            lung_temp=25.0,
            lung_rh=60.0,
            outdoor_temp=12.0,
            outdoor_rh=50.0,
            config=no_quiet_cfg,
            counters=counters,
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    assert any(
        h.code == "open_window_dry" and h.severity == "info" for h in res_no_quiet.action_hints
    )

    res_quiet, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(23, 0),
            phase=GrowthPhase.LATE_VEG,
            tent_temp=25.0,
            tent_rh=64.5,
            lung_temp=25.0,
            lung_rh=60.0,
            outdoor_temp=12.0,
            outdoor_rh=50.0,
            config=quiet_cfg,
            counters=counters,
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    assert all(h.code != "open_window_dry" for h in res_quiet.action_hints)

    # Urgent mold risk (65% RH > 55% ceiling) during quiet hours -> warning hint fires with AH delta
    res_mold, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(23, 0),
            tent_temp=21.0,
            tent_rh=65.0,
            lung_temp=21.0,
            lung_rh=64.0,
            outdoor_temp=12.0,
            outdoor_rh=50.0,
            config=quiet_cfg,
            counters=counters,
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    dry_hints = [h for h in res_mold.action_hints if h.code == "open_window_dry"]
    assert len(dry_hints) == 1
    assert dry_hints[0].severity == "warning"
    assert dry_hints[0].expected_benefit_key == "outdoor_ah_delta_g_m3"
    assert dry_hints[0].expected_delta is not None and dry_hints[0].expected_delta > 0.0


def test_close_window_heat_and_warmer_outdoor_suppression() -> None:
    """close_window_heat fires when window is open, tent cold, and outdoors colder — never if outdoors warmer."""
    start = datetime(2026, 1, 15, 12, 0, tzinfo=UTC)

    # Window open + cold tent + colder outdoors -> fires after 10 min
    res_cold, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=18.0,
            tent_rh=45.0,
            lung_temp=17.0,
            lung_rh=45.0,
            window_open=True,
            outdoor_temp=5.0,
            outdoor_rh=60.0,
            counters=counters,
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    close_hints = [h for h in res_cold.action_hints if h.code == "close_window_heat"]
    assert len(close_hints) == 1
    assert close_hints[0].severity == "warning"
    assert close_hints[0].expected_delta == 12.0

    # Window open + cold tent + WARMER outdoors -> never suggest closing window!
    res_warm_out, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=18.0,
            tent_rh=45.0,
            lung_temp=17.0,
            lung_rh=45.0,
            window_open=True,
            outdoor_temp=24.0,
            outdoor_rh=40.0,
            counters=counters,
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    assert all(h.code != "close_window_heat" for h in res_warm_out.action_hints)


def test_tank_filter_raise_light_and_water_manually_hints() -> None:
    """Equipment, filter wear, thermal light dimming, and manual watering hints fire accurately."""
    start = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)

    # 1) Empty humidifier tank (<2.5W after 60s settle):
    #    - Suppressed when headline status is already FAULT_EMPTY_TANK (avoids 3 stacked alerts).
    #    - Fires when a higher-priority status (e.g. P1 mold guard) masks FAULT_EMPTY_TANK.
    hum_act = ActuatorStateSnapshot(
        "humidifier.tent",
        ActuatorRole.HUMIDIFIER,
        is_on=True,
        power_w=0.5,
        last_changed_at=start - timedelta(minutes=5),
    )
    res_tank_suppressed, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=24.0,
            tent_rh=45.0,
            actuators=(hum_act,),
            counters=counters,
        ),
        start=start,
        ticks=2,
        step_seconds=int(DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS // 2),
    )
    assert res_tank_suppressed.status is ControllerStatus.FAULT_EMPTY_TANK
    assert all(h.code != "refill_or_empty_appliance" for h in res_tank_suppressed.action_hints)

    res_tank, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=24.0,
            tent_rh=78.0,  # P1 mold guard masks FAULT_EMPTY_TANK headline
            actuators=(hum_act,),
            counters=counters,
        ),
        start=start,
        ticks=2,
        step_seconds=int(DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS // 2),
    )
    assert res_tank.status is not ControllerStatus.FAULT_EMPTY_TANK
    tank_hints = [h for h in res_tank.action_hints if h.code == "refill_or_empty_appliance"]
    assert len(tank_hints) == 1
    assert tank_hints[0].detail_target == "humidifier"
    assert "Refill humidifier tank" in format_action_hint(tank_hints[0], lang="en")["title"]
    assert "Befeuchter-Tank nachfüllen" in format_action_hint(tank_hints[0], lang="de")["title"]

    # 2) Carbon filter wear 85–94.9% -> info with floored %; >= 95% -> suppressed for Tier-1 alert
    res_filter = evaluate_tick(
        _snap(
            now=start + timedelta(seconds=600),
            counters=PersistentCounters(
                last_tick_utc=start,
                carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.896,
            ),
        )
    )
    flt = [h for h in res_filter.action_hints if h.code == "check_filter"]
    assert len(flt) == 1
    assert flt[0].severity == "info"
    assert flt[0].expected_delta == 89.0

    res_filter_replace = evaluate_tick(
        _snap(
            now=start + timedelta(seconds=600),
            counters=PersistentCounters(
                last_tick_utc=start,
                carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.95,
            ),
        )
    )
    assert all(h.code != "check_filter" for h in res_filter_replace.action_hints)

    # 3) Raise light on persistent P1 thermal dimming (>31C) while cooling unhandled
    light_act = ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 80.0)
    res_light, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=34.0,
            tent_rh=45.0,
            lung_temp=34.0,
            lung_rh=45.0,
            actuators=(light_act,),
            counters=counters,
        ),
        start=start,
        ticks=2,
        step_seconds=300,
    )
    assert any(h.code == "raise_light" and h.severity == "warning" for h in res_light.action_hints)

    # 4) Water manually via irrigation_hint_zones & apply_irrigation_action_hints
    dry_zone = IrrigationHintZone(
        zone_id="z1",
        name="Pot A",
        locked=True,
        needs_manual_watering=True,
        vwc_deficit_pct=5.5,
    )
    snap_irr = _snap(
        now=start + timedelta(seconds=600),
        counters=PersistentCounters(last_tick_utc=start),
    )
    base_res = evaluate_tick(snap_irr)
    merged = apply_irrigation_action_hints(snap_irr, base_res, (dry_zone,))
    water_hints = [h for h in merged.action_hints if h.code == "water_manually"]
    assert len(water_hints) == 1
    assert water_hints[0].severity == "warning"
    assert water_hints[0].detail_target == "Pot A"
    assert water_hints[0].expected_delta == 5.5
    assert "Pot A" in format_action_hint(water_hints[0], lang="en")["detail"]


def test_open_tent_door_brief_strictly_blocked_during_flowering_dark_period() -> None:
    """Invariant #4: NEVER suggest opening the tent door during guarded flowering nights."""
    start = datetime(2026, 7, 1, 22, 0, tzinfo=UTC)

    # Nighttime (22:00, lights off, Late Flower dark_period_light_leak_guard=True): MUST NOT fire
    res_dark, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(22, 0),
            phase=GrowthPhase.LATE_FLOWER,
            tent_temp=25.0,
            tent_rh=45.0,
            lung_temp=19.0,
            lung_rh=45.0,
            counters=counters,
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    assert all(h.code != "open_tent_door_brief" for h in res_dark.action_hints)

    # Daytime (12:00, lights on, no exhaust configured, room cooler by 6C) -> fires low-prio info hint
    res_day, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(12, 0),
            phase=GrowthPhase.LATE_FLOWER,
            tent_temp=29.0,
            tent_rh=45.0,
            lung_temp=21.0,
            lung_rh=45.0,
            counters=counters,
        ),
        start=datetime(2026, 7, 1, 12, 0, tzinfo=UTC),
        ticks=3,
        step_seconds=300,
    )
    door_hints = [h for h in res_day.action_hints if h.code == "open_tent_door_brief"]
    assert len(door_hints) == 1
    assert door_hints[0].severity == "info"
    assert door_hints[0].expected_benefit_key == "room_temp_delta_c"


def test_global_suppressions_and_lung_room_assist_suppression() -> None:
    """Hints suppress in Standby, Curing, tending, degraded fusion, and when Lung Room handles load."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    prev = PersistentCounters(
        last_tick_utc=now - timedelta(seconds=600),
        action_hints=ActionHintState(pending_seconds=(("open_window_cool", 600.0),)),
    )

    for mode, phase, tent_t, maint in (
        (OperatingMode.STANDBY, GrowthPhase.LATE_FLOWER, 30.0, None),
        (OperatingMode.AUTOPILOT, GrowthPhase.CURING, 30.0, None),
        (OperatingMode.AUTOPILOT, GrowthPhase.LATE_FLOWER, None, None),
        (OperatingMode.AUTOPILOT, GrowthPhase.LATE_FLOWER, 30.0, now + timedelta(minutes=20)),
    ):
        res = evaluate_tick(
            _snap(
                now=now,
                mode=mode,
                phase=phase,
                tent_temp=tent_t,
                lung_temp=29.0,
                outdoor_temp=18.0,
                outdoor_rh=45.0,
                counters=prev,
                maintenance_pause_until=maint,
            )
        )
        assert res.action_hints == ()

    # Lung Room actively cooling with room AC suppresses open_window_cool after arbitration
    snap_lung = _snap(
        now=now,
        tent_temp=28.5,
        tent_rh=45.0,
        lung_temp=27.0,
        lung_rh=45.0,
        outdoor_temp=18.0,
        outdoor_rh=45.0,
        counters=prev,
    )
    raw_res = evaluate_tick(snap_lung)
    assert any(h.code == "open_window_cool" for h in raw_res.action_hints)
    assert raw_res.lung_room_demand is not None

    room_targets = SharedLungRoomTargets(cooler_id="climate.room_ac")
    arb = arbitrate_lung_room(
        [raw_res.lung_room_demand],
        room_targets,
        now_utc=now,
    )
    reconciled = reconcile_lung_room_assist(
        raw_res,
        snapshot=snap_lung,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb),
    )
    assert all(h.code != "open_window_cool" for h in reconciled.action_hints)


def test_snooze_dismiss_and_stage3_effectiveness_cooldown() -> None:
    """Manual snooze, episode-scoped dismiss (re-arms on clear), and 30-min ineffective 6 h cooldown."""
    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)

    # 1) Activate open_window_cool at t0 + 600s
    res_active, counters = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=28.0,
            lung_rh=45.0,
            outdoor_temp=18.0,
            outdoor_rh=45.0,
            counters=counters,
        ),
        start=t0,
        ticks=2,
        step_seconds=300,
    )
    assert len(res_active.action_hints) == 1

    # 2) Effectiveness auto-cooldown: still 28.5 C after 30 min -> auto-cooldown for 6 h!
    t_30m = t0 + timedelta(seconds=300 + int(DEFAULT_ACTION_HINT_EFFECTIVENESS_WINDOW_SECONDS))
    res_ineff = evaluate_tick(
        _snap(
            now=t_30m,
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=28.0,
            lung_rh=45.0,
            outdoor_temp=18.0,
            outdoor_rh=45.0,
            counters=counters,
        )
    )
    assert res_ineff.action_hints == ()
    snooze_map = dict(res_ineff.counters.action_hints.snoozed_until)
    assert "open_window_cool" in snooze_map
    assert (snooze_map["open_window_cool"] - t_30m).total_seconds() == pytest.approx(21600.0)

    # 3) If error DOES improve by >= 0.25 C over 30 min, keep hint active and roll window forward
    res_prog = evaluate_tick(
        _snap(
            now=t_30m,
            tent_temp=27.8,
            tent_rh=45.0,
            lung_temp=27.5,
            lung_rh=45.0,
            outdoor_temp=18.0,
            outdoor_rh=45.0,
            counters=counters,
        )
    )
    assert len(res_prog.action_hints) == 1
    assert dict(res_prog.counters.action_hints.active_since)["open_window_cool"] == t_30m

    # 4) Manual snooze (clamped 15..1440) and invalid code rejection
    with pytest.raises(ValueError, match="Unknown action hint code"):
        apply_action_hint_snooze(counters, code="nonexistent", now_utc=t_30m)
    snoozed = apply_action_hint_snooze(
        counters, code="open_window_cool", now_utc=t_30m, snooze_minutes=120, dismiss=False
    )
    assert dict(snoozed.action_hints.snoozed_until)["open_window_cool"] == t_30m + timedelta(
        minutes=120
    )

    # 5) Dismiss suppresses during current episode, then auto-rearms once condition clears
    dismissed = apply_action_hint_snooze(
        counters, code="open_window_cool", now_utc=t_30m, dismiss=True
    )
    assert "open_window_cool" in dismissed.action_hints.dismissed_codes
    still_hot = evaluate_tick(
        _snap(
            now=t_30m + timedelta(seconds=600),
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=28.0,
            lung_rh=45.0,
            outdoor_temp=18.0,
            outdoor_rh=45.0,
            counters=dismissed,
        )
    )
    assert still_hot.action_hints == ()
    assert "open_window_cool" in still_hot.counters.action_hints.dismissed_codes

    # Condition clears (23.0 C in-band) -> dismissal cleared!
    cleared = evaluate_tick(
        _snap(
            now=t_30m + timedelta(seconds=900),
            tent_temp=23.0,
            tent_rh=45.0,
            lung_temp=22.0,
            lung_rh=45.0,
            outdoor_temp=18.0,
            outdoor_rh=45.0,
            counters=still_hot.counters,
        )
    )
    assert "open_window_cool" not in cleared.counters.action_hints.dismissed_codes


def test_store_action_hints_roundtrip_and_lifecycle_resets() -> None:
    """action_hint counter fields roundtrip cleanly and phase/run resets behave properly."""
    assert STORAGE_MINOR_VERSION == 2
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        operating_mode=OperatingMode.AUTOPILOT,
        counters=PersistentCounters(
            run_started_at=now - timedelta(days=10),
            phase_started_at=now - timedelta(days=5),
            action_hints=ActionHintState(
                pending_seconds=(("open_window_cool", 450.0),),
                snoozed_until=(("open_window_dry", now + timedelta(hours=2)),),
                dismissed_codes=("check_filter",),
                active_since=(("open_window_cool", now - timedelta(minutes=15)),),
                baseline_error=(("open_window_cool", 1.8),),
                counts=(("open_window_cool", 4), ("open_window_dry", 2)),
            ),
        ),
    )
    raw = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(raw)
    assert reloaded.counters.action_hints.pending_seconds == (("open_window_cool", 450.0),)
    assert reloaded.counters.action_hints.snoozed_until == (
        ("open_window_dry", now + timedelta(hours=2)),
    )
    assert reloaded.counters.action_hints.dismissed_codes == ("check_filter",)
    assert reloaded.counters.action_hints.active_since == (
        ("open_window_cool", now - timedelta(minutes=15)),
    )
    assert reloaded.counters.action_hints.baseline_error == (("open_window_cool", 1.8),)
    assert reloaded.counters.action_hints.counts == (
        ("open_window_cool", 4),
        ("open_window_dry", 2),
    )
    assert count_climate_action_hints(reloaded.counters.action_hints.counts) == 6

    # Missing action_hints block inside counters loads with clean empty defaults
    stripped = {
        **raw,
        "counters": {k: v for k, v in raw["counters"].items() if k != "action_hints"},
    }
    upgraded = StoredGrowboxState.from_dict(stripped)
    assert not upgraded.counters.action_hints.pending_seconds
    assert not upgraded.counters.action_hints.counts

    # Phase change clears transient hint timers/dismissals while keeping run counts & snoozes
    apply_phase_change(reloaded, now=now, next_phase=GrowthPhase.LATE_FLOWER)
    assert not reloaded.counters.action_hints.pending_seconds
    assert not reloaded.counters.action_hints.dismissed_codes
    assert not reloaded.counters.action_hints.active_since
    assert reloaded.counters.action_hints.counts == (
        ("open_window_cool", 4),
        ("open_window_dry", 2),
    )
    assert reloaded.counters.action_hints.snoozed_until == (
        ("open_window_dry", now + timedelta(hours=2)),
    )


def test_simulator_reference_run_has_zero_false_positive_action_hints() -> None:
    """Healthy 24 h reference simulation emits zero spurious action hints."""
    summary = run_simulation(phase=GrowthPhase.LATE_FLOWER, hours=24)
    assert summary.action_hint_ticks == 0


def test_setup_advisor_stage3_frequent_manual_action_hints(hass: HomeAssistant) -> None:
    """Setup Advisor surfaces P4 info recommendation when >= 5 manual climate hints occurred."""
    entry = make_growbox_entry(
        name="Advisor Tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        grow_light="light.led",
        exhaust_fan="fan.exh",
    )
    entry.add_to_hass(hass)
    report = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0),
        active_phase=GrowthPhase.LATE_FLOWER,
        action_hint_counts=(("open_window_cool", 3), ("open_window_dry", 3)),
    )
    codes = [r.code for r in report.recommendations]
    assert "frequent_manual_action_hints" in codes
    rec = next(r for r in report.recommendations if r.code == "frequent_manual_action_hints")
    assert rec.priority == "P4"
    assert "6 times" in rec.reason(lang="en")
    assert "6-mal" in rec.reason(lang="de")


async def test_action_hint_entities_trigger_condition_logbook_and_ws_snooze(
    hass: HomeAssistant,
) -> None:
    """End-to-end HA test: status attr, disabled binary sensor, trigger/condition, logbook, WS snooze."""
    hass.states.async_set("sensor.tent_t", "29.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.tent_rh", "48.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "weather.home",
        "sunny",
        {"temperature": 17.0, "humidity": 45.0, "temperature_unit": "°C"},
    )
    entry = make_growbox_entry(
        name="Hint Tent",
        temp_sensors=("sensor.tent_t",),
        humidity_sensors=("sensor.tent_rh",),
        carbon_filter_installed=True,
        options={
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.home",
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)

    # Diagnostic binary sensor exists and is enabled by default so triggers/conditions work out of the box
    hint_eid = ent_reg.async_get_entity_id(
        "binary_sensor", DOMAIN, f"{entry.entry_id}_action_hint_active"
    )
    assert hint_eid is not None
    reg_entry = ent_reg.async_get(hint_eid)
    assert reg_entry is not None
    assert reg_entry.disabled_by is None
    coord = entry.runtime_data.coordinator

    # Seed pending timer to threshold so next refresh immediately activates open_window_cool
    coord.stored_state.counters = PersistentCounters(
        last_tick_utc=datetime.now(UTC) - timedelta(seconds=60),
        action_hints=ActionHintState(
            pending_seconds=(("open_window_cool", DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS),)
        ),
    )
    await coord.async_refresh()
    await hass.async_block_till_done()

    # Check status sensor attribute and overview widget payload
    status_eid = status_entity_id(hass, entry.entry_id)
    st = hass.states.get(status_eid)
    assert st is not None
    hints_attr = st.attributes.get("action_hints")
    assert isinstance(hints_attr, list) and len(hints_attr) == 1
    assert hints_attr[0]["code"] == "open_window_cool"

    ov = build_growbox_overview_response(hass, growbox="Hint Tent", language="en")
    assert ov["found"] is True
    assert ov["status"]["action_hints"][0]["code"] == "open_window_cool"

    # Check diagnostic binary sensor ON + attributes
    bs = hass.states.get(hint_eid)
    assert bs is not None
    assert bs.state == "on"
    assert bs.attributes["hint_codes"] == ["open_window_cool"]

    # Check native trigger & condition match the enabled binary sensor
    all_eids = {s.entity_id for s in hass.states.async_all()}
    trig = ActionHintActiveTrigger(
        hass,
        TriggerConfig(
            key=f"{DOMAIN}.action_hint_active",
            target={"entity_id": sorted(all_eids)},
            options={},
        ),
    )
    cond = ActionHintActiveCondition(
        hass,
        ConditionConfig(
            target={"entity_id": sorted(all_eids)},
            options={"behavior": "any"},
        ),
    )
    assert hint_eid in trig.entity_filter(all_eids)
    assert hint_eid in cond.entity_filter(all_eids)
    cond.async_unload()

    # Check logbook formatting for action_hint kind
    msg_en = format_activity_message(
        {"kind": "action_hint", "reason_key": "open_window_cool"}, language="en"
    )
    msg_de = format_activity_message(
        {"kind": "action_hint", "reason_key": "refill_or_empty_appliance", "detail": "humidifier"},
        language="de",
    )
    assert "Open window to cool" in msg_en
    assert "Befeuchter-Tank nachfüllen" in msg_de

    # Test WS kraut_control/snooze_action_hint: invalid code, not found, then valid snooze
    conn = MagicMock()
    _ws_handle_snooze_action_hint(
        hass, conn, {"id": 1, "type": WS_TYPE_SNOOZE_ACTION_HINT, "code": "bad_code"}
    )
    await hass.async_block_till_done()
    conn.send_error.assert_called_once_with(
        1, "invalid_action_hint_code", "Unknown action hint code."
    )

    conn.reset_mock()
    _ws_handle_snooze_action_hint(
        hass,
        conn,
        {
            "id": 2,
            "type": WS_TYPE_SNOOZE_ACTION_HINT,
            "code": "open_window_cool",
            "growbox": "No Such Tent",
        },
    )
    await hass.async_block_till_done()
    conn.send_error.assert_called_once_with(2, "growbox_not_found", "Growbox not found.")

    conn.reset_mock()
    _ws_handle_snooze_action_hint(
        hass,
        conn,
        {
            "id": 3,
            "type": WS_TYPE_SNOOZE_ACTION_HINT,
            "code": "open_window_cool",
            "entity_id": status_eid,
            "snooze_minutes": 120,
            "dismiss": False,
        },
    )
    await hass.async_block_till_done()
    conn.send_result.assert_called_once_with(
        3,
        {"ok": True, "code": "open_window_cool", "dismissed": False},
    )

    # Hint immediately disappears from status sensor and binary sensor turns OFF
    st_after = hass.states.get(status_eid)
    assert st_after is not None
    assert st_after.attributes["action_hints"] == []
    bs_after = hass.states.get(hint_eid)
    assert bs_after is not None
    assert bs_after.state == "off"

    # Verify apply_finish_run preserves action_hint_counts for post-harvest Setup Advisor/export,
    # whereas apply_start_new_run clears per-run counts cleanly.
    coord.stored_state.counters = PersistentCounters(
        run_started_at=datetime.now(UTC) - timedelta(days=5),
        phase_started_at=datetime.now(UTC) - timedelta(days=5),
        last_tick_utc=datetime.now(UTC),
        action_hints=ActionHintState(counts=(("open_window_cool", 6),)),
    )
    apply_finish_run(hass, entry, coord.stored_state, now=datetime.now(UTC))
    assert coord.stored_state.counters.action_hints.counts == (("open_window_cool", 6),)

    apply_start_new_run(hass, entry, coord.stored_state, now=datetime.now(UTC))
    assert not coord.stored_state.counters.action_hints.counts
    assert not coord.stored_state.counters.action_hints.snoozed_until

    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


def test_advisor_mode_emits_window_hints_when_appliances_only_planned() -> None:
    """Monitor-Only (Advisor) mode does not dispatch appliances, so window hints still fire."""
    start = datetime(2026, 7, 1, 14, 0, tzinfo=UTC)
    actuators = (
        ActuatorStateSnapshot(
            actuator_id="switch.tent_cooler",
            role=ActuatorRole.COOLER,
            is_on=False,
        ),
        ActuatorStateSnapshot(
            actuator_id="switch.tent_dehum",
            role=ActuatorRole.DEHUMIDIFIER,
            is_on=False,
        ),
    )
    res, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            mode=OperatingMode.ADVISOR,
            tent_temp=27.5,
            tent_rh=64.0,
            lung_temp=26.5,
            lung_rh=62.0,
            outdoor_temp=16.0,
            outdoor_rh=40.0,
            actuators=actuators,
            counters=counters,
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    codes = {h.code for h in res.action_hints}
    assert "open_window_cool" in codes
    assert "open_window_dry" in codes


def test_setup_advisor_emits_frequent_hints_alongside_p4_oversizing(hass: HomeAssistant) -> None:
    """P4 info-only oversizing hints must not suppress frequent_manual_action_hints."""
    hass.states.async_set(
        "fan.ec_exhaust",
        "on",
        {"percentage": 20, "percentage_step": 1, "supported_features": 1},
    )
    entry = make_growbox_entry(
        name="Oversized Exhaust Tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        exhaust_fan="fan.ec_exhaust",
        carbon_filter_installed=False,
        options={},
    )
    entry.add_to_hass(hass)
    report = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=200.0),
        role_load=(
            (
                ActuatorRole.EXHAUST_FAN.value,
                RoleLoadCounters(lights_on_hours=120.0, lights_on_min_hours=115.0),
            ),
        ),
        action_hint_counts=(("open_window_cool", 6),),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    rec_codes = {r.code for r in report.recommendations}
    assert "oversized_exhaust_fan" in rec_codes
    assert "frequent_manual_action_hints" in rec_codes


def test_temporary_suppression_preserves_dismissals_and_counts() -> None:
    """Opening tent door (PAUSED_DOOR_OPEN) freezes dismissals so closing door does not re-trigger."""
    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    cfg = ControllerConfig(lights_on_time=time(6, 0), auto_tending_enabled=True)
    worn_hours = CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.9

    # 1) check_filter fires after 600s persistence (count == 1)
    res_active = evaluate_tick(
        _snap(
            now=t0 + timedelta(seconds=600),
            tent_temp=23.0,
            tent_rh=45.0,
            config=cfg,
            counters=PersistentCounters(
                last_tick_utc=t0,
                carbon_filter_wear_hours=worn_hours,
            ),
        )
    )
    assert [h.code for h in res_active.action_hints] == ["check_filter"]
    assert dict(res_active.counters.action_hints.counts)["check_filter"] == 1

    # 2) User dismisses check_filter
    dismissed_counters = apply_action_hint_snooze(
        res_active.counters,
        code="check_filter",
        now_utc=t0 + timedelta(seconds=600),
        dismiss=True,
    )
    assert "check_filter" in dismissed_counters.action_hints.dismissed_codes

    # 3) Tent door opens -> PAUSED_DOOR_OPEN hides hints while preserving dismissal
    door_open_snap = _snap(
        now=t0 + timedelta(seconds=720),
        tent_temp=23.0,
        tent_rh=45.0,
        tent_door_open=True,
        config=cfg,
        counters=dismissed_counters,
    )
    res_door_open = evaluate_tick(door_open_snap)
    assert res_door_open.action_hints == ()
    assert "check_filter" in res_door_open.counters.action_hints.dismissed_codes

    # Irrigation hint merge during temporary pause also preserves dismissals
    dry_zone = IrrigationHintZone(
        zone_id="z1", name="Pot A", locked=True, needs_manual_watering=True, vwc_deficit_pct=5.0
    )
    res_door_irr = apply_irrigation_action_hints(door_open_snap, res_door_open, (dry_zone,))
    assert "check_filter" in res_door_irr.counters.action_hints.dismissed_codes

    # 4) Door closes & linger expires -> dismissal stays intact, count stays 1 (no re-trigger!)
    res_closed = evaluate_tick(
        _snap(
            now=t0 + timedelta(seconds=1200),
            tent_temp=23.0,
            tent_rh=45.0,
            tent_door_open=False,
            config=cfg,
            counters=res_door_irr.counters,
        )
    )
    assert all(h.code != "check_filter" for h in res_closed.action_hints)
    assert "check_filter" in res_closed.counters.action_hints.dismissed_codes
    assert dict(res_closed.counters.action_hints.counts)["check_filter"] == 1

    # 5) Explicit STANDBY clears dismissals as expected
    res_standby = evaluate_tick(
        _snap(
            now=t0 + timedelta(seconds=1500),
            mode=OperatingMode.STANDBY,
            tent_temp=23.0,
            tent_rh=45.0,
            config=cfg,
            counters=res_closed.counters,
        )
    )
    assert "check_filter" not in res_standby.counters.action_hints.dismissed_codes


def test_action_hints_exhaust_coverage_cold_dry_guard_monitor_raise_light_and_pre_dark_door() -> (
    None
):
    """Verify explicit exhaust coverage, cold-tent open_window_dry guard, monitor-only raise_light, and pre-dark door block."""
    start = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)

    # 1) Exhaust actively drying while headline status is COOLING_ACTIVE suppresses open_window_dry
    acts_cool_exh = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 60.0),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, True),
    )
    res_cool_dry, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            phase=GrowthPhase.LATE_VEG,  # day 24.5-25.5, RH 55-60, max 65
            tent_temp=26.2,
            tent_rh=64.5,  # rh_excess = 4.5 >= 4.0, below 65% mold ceiling
            lung_temp=22.0,
            lung_rh=45.0,  # cool & dry intake -> exhaust handles both cooling & drying
            outdoor_temp=15.0,
            outdoor_rh=40.0,
            actuators=acts_cool_exh,
            counters=counters,
            config=ControllerConfig(lights_on_time=time(6, 0), carbon_filter_installed=False),
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    assert all(h.code != "open_window_dry" for h in res_cool_dry.action_hints)

    # 2) Cold tent (temp_err <= -0.8 °C) with colder outdoor air suppresses non-mold open_window_dry
    res_cold_dry, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            phase=GrowthPhase.LATE_VEG,  # day 24.5-25.5, RH 55-60, max 65
            tent_temp=23.0,  # temp_err = -1.5 <= -0.8
            tent_rh=64.5,  # non-mold RH excess (+4.5%)
            lung_temp=23.0,
            lung_rh=62.0,
            outdoor_temp=12.0,  # colder than tent (12 < 23)
            outdoor_rh=50.0,
            config=ControllerConfig(lights_on_time=time(6, 0), carbon_filter_installed=False),
            counters=counters,
        ),
        start=start,
        ticks=3,
        step_seconds=300,
    )
    assert all(h.code != "open_window_dry" for h in res_cold_dry.action_hints)

    # 3) Monitor-only setup with NO bound GROW_LIGHT still emits raise_light on high_temperature_dimming
    res_monitor_light, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            phase=GrowthPhase.LATE_FLOWER,
            mode=OperatingMode.ADVISOR,
            tent_temp=34.0,  # > thermal_dim_start_c (31.0) -> safety event high_temperature_dimming
            tent_rh=45.0,
            lung_temp=34.0,
            lung_rh=45.0,
            actuators=(),  # No bound GROW_LIGHT entity!
            counters=counters,
        ),
        start=start,
        ticks=2,
        step_seconds=300,
    )
    assert any(
        h.code == "raise_light" and h.severity == "warning" for h in res_monitor_light.action_hints
    )

    # 4) Pre-dark purge in guarded flowering blocks open_tent_door_brief right before dark period
    res_pre_dark, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(17, 50),  # 10 min before 18:00 flowering dark period
            phase=GrowthPhase.LATE_FLOWER,  # dark_period_light_leak_guard=True
            tent_temp=26.5,  # temp_err = +2.5 >= 1.5
            tent_rh=50.0,  # triggers pre_dark_purge
            lung_temp=20.0,
            lung_rh=35.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
            counters=counters,
            config=ControllerConfig(lights_on_time=time(6, 0), max_exhaust_pct=40.0),
        ),
        start=datetime(2026, 7, 1, 17, 45, tzinfo=UTC),
        ticks=3,
        step_seconds=300,
    )
    assert all(h.code != "open_tent_door_brief" for h in res_pre_dark.action_hints)


def test_action_hints_transition_ramp_and_stratification_ssot() -> None:
    """Action hints honor the 45-min transition ramp and vertical canopy stratification (B4)."""
    # 1) 10 min after lights-off on 12/12 LATE_FLOWER (day 20-24C -> night 16-20C),
    # ramped ceiling is ~23.1C, so 22.5C is in-band and must NOT falsely suggest open_window_cool.
    res_ramp, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(18, 10),
            phase=GrowthPhase.LATE_FLOWER,
            tent_temp=22.5,
            tent_rh=45.0,
            lung_temp=22.5,
            lung_rh=45.0,
            outdoor_temp=14.0,
            outdoor_rh=45.0,
            counters=counters,
            config=ControllerConfig(lights_on_time=time(6, 0), carbon_filter_installed=False),
        ),
        start=datetime(2026, 7, 1, 18, 5, tzinfo=UTC),
        ticks=3,
        step_seconds=300,
    )
    assert all(h.code != "open_window_cool" for h in res_ramp.action_hints)

    # 2) Under vertical stratification (fused tent 23.0C in-band, canopy thermal 33.0C > dim start),
    # P1 thermal override propagates to both open_window_cool (warning) and raise_light.
    res_strat, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(12, 0),
            phase=GrowthPhase.LATE_FLOWER,
            tent_temp=23.0,
            thermal_temp=33.0,
            tent_rh=45.0,
            lung_temp=23.0,
            lung_rh=45.0,
            outdoor_temp=15.0,
            outdoor_rh=45.0,
            counters=counters,
            config=ControllerConfig(lights_on_time=time(6, 0), carbon_filter_installed=False),
        ),
        start=datetime(2026, 7, 1, 12, 0, tzinfo=UTC),
        ticks=3,
        step_seconds=300,
    )
    hints_by_code = {h.code: h for h in res_strat.action_hints}
    assert "open_window_cool" in hints_by_code
    assert hints_by_code["open_window_cool"].severity == "warning"
    assert "raise_light" in hints_by_code

    # 3) Idempotent temporary-suppression fast path in apply_irrigation_action_hints
    paused_snap = _snap(
        now=datetime(2026, 7, 1, 12, 5, tzinfo=UTC),
        tent_door_open=True,
        config=ControllerConfig(lights_on_time=time(6, 0), auto_tending_enabled=True),
    )
    paused_res = evaluate_tick(paused_snap)
    assert apply_irrigation_action_hints(paused_snap, paused_res, ()) is paused_res


def test_refill_hint_dismissal_survives_fault_empty_tank_p1_toggles_and_nan_filter() -> None:
    """Dismissal of refill_or_empty_appliance persists across FAULT_EMPTY_TANK <-> P1 toggles."""
    from dataclasses import replace

    from custom_components.kraut_control.engine import (
        ControllerStatus,
        PriorityTier,
        TickResult,
        apply_action_hint_snooze,
    )
    from custom_components.kraut_control.engine.action_hints import compute_action_hints
    from custom_components.kraut_control.engine.models import SafetyEvent

    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    tank_event = SafetyEvent(
        code="humidifier_tank_empty_or_idle",
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        message_key="humidifier_tank_empty_or_idle",
    )

    def _base_result(
        status: ControllerStatus, *, with_tank: bool, counters: PersistentCounters
    ) -> TickResult:
        return TickResult(
            status=status,
            reason_key="test",
            is_lights_on=True,
            active_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD
            if status is ControllerStatus.DEHUMIDIFYING
            else PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            growbox_metrics=None,
            lung_room_metrics=None,
            commands=(),
            safety_events=(tank_event,) if with_tank else (),
            counters=counters,
            next_wakeup_utc=t0 + timedelta(minutes=5),
        )

    # 1) User dismisses refill_or_empty_appliance while P1 DEHUMIDIFYING supersedes FAULT_EMPTY_TANK
    dismissed_counters = apply_action_hint_snooze(
        PersistentCounters(last_tick_utc=t0),
        code="refill_or_empty_appliance",
        now_utc=t0,
        dismiss=True,
    )
    snap_fault = _snap(
        now=t0 + timedelta(minutes=1),
        counters=dismissed_counters,
    )
    # 2) P1 clears -> status flips to FAULT_EMPTY_TANK while tank event remains active
    hints_fault, c_after_fault = compute_action_hints(
        snap_fault,
        _base_result(
            ControllerStatus.FAULT_EMPTY_TANK, with_tank=True, counters=dismissed_counters
        ),
    )
    assert hints_fault == ()
    assert "refill_or_empty_appliance" in c_after_fault.action_hints.dismissed_codes

    # 3) P1 returns -> dismissal is STILL respected (hint does not re-emit!)
    snap_p1 = _snap(
        now=t0 + timedelta(minutes=10),
        counters=c_after_fault,
    )
    hints_p1, c_after_p1 = compute_action_hints(
        snap_p1,
        _base_result(ControllerStatus.DEHUMIDIFYING, with_tank=True, counters=c_after_fault),
    )
    assert all(h.code != "refill_or_empty_appliance" for h in hints_p1)
    assert "refill_or_empty_appliance" in c_after_p1.action_hints.dismissed_codes

    # 4) User refills tank -> safety event clears -> dismissal re-arms
    snap_clear = _snap(
        now=t0 + timedelta(minutes=15),
        counters=c_after_p1,
    )
    _, c_cleared = compute_action_hints(
        snap_clear,
        _base_result(ControllerStatus.OPTIMAL, with_tank=False, counters=c_after_p1),
    )
    assert "refill_or_empty_appliance" not in c_cleared.action_hints.dismissed_codes

    # 5) Non-finite NaN/Inf carbon_filter_wear_hours never triggers check_filter or crashes
    for bad_wear in (float("nan"), float("inf")):
        bad_counters = replace(c_cleared, carbon_filter_wear_hours=bad_wear)
        snap_bad = _snap(now=t0 + timedelta(minutes=20), counters=bad_counters)
        hints_bad, _ = compute_action_hints(
            snap_bad,
            _base_result(ControllerStatus.OPTIMAL, with_tank=False, counters=bad_counters),
        )
        assert all(h.code != "check_filter" for h in hints_bad)


def test_timezone_normalization_backward_clock_steps_and_snooze_bounds() -> None:
    """Naive/offset timestamps, backward clock steps, snooze bounds, and count coercion stay safe."""
    from datetime import timezone

    from custom_components.kraut_control.const import (
        DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES,
        DEFAULT_ACTION_HINT_MIN_SNOOZE_MINUTES,
        DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    )
    from custom_components.kraut_control.engine import PriorityTier, TickResult
    from custom_components.kraut_control.engine.action_hints import compute_action_hints

    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    tz_plus2 = timezone(timedelta(hours=2))
    naive_t0 = datetime(2026, 7, 1, 12, 0)
    offset_t0 = t0.astimezone(tz_plus2)

    # 1) Snooze clamping across bounds, huge ints, floats, booleans, and non-finite inputs
    seed_counters = PersistentCounters(
        action_hints=ActionHintState(
            pending_seconds=(("open_window_dry", 120.0), ("raise_light", float("nan"))),
            snoozed_until=(
                ("open_window_dry", naive_t0 + timedelta(days=5)),  # future jump > 24h
                ("close_window_heat", t0 - timedelta(minutes=1)),  # expired
            ),
            active_since=(("open_window_dry", offset_t0 - timedelta(minutes=5)),),
            baseline_error=(("open_window_dry", 5.0), ("raise_light", float("inf"))),
        )
    )
    snoozed_min = apply_action_hint_snooze(
        seed_counters, code="open_window_cool", now_utc=naive_t0, snooze_minutes=1
    )
    s_map = dict(snoozed_min.action_hints.snoozed_until)
    assert s_map["open_window_cool"] == t0 + timedelta(
        minutes=DEFAULT_ACTION_HINT_MIN_SNOOZE_MINUTES
    )
    # Preserved snooze > 24h is clamped to max horizon and expired snooze is dropped.
    assert s_map["open_window_dry"] == t0 + timedelta(
        minutes=DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES
    )
    assert "close_window_heat" not in s_map
    assert dict(snoozed_min.action_hints.active_since)["open_window_dry"] == t0 - timedelta(
        minutes=5
    )
    assert "raise_light" not in dict(snoozed_min.action_hints.pending_seconds)
    assert "raise_light" not in dict(snoozed_min.action_hints.baseline_error)

    snoozed_huge = apply_action_hint_snooze(
        seed_counters, code="open_window_cool", now_utc=offset_t0, snooze_minutes=10**400
    )
    assert dict(snoozed_huge.action_hints.snoozed_until)["open_window_cool"] == t0 + timedelta(
        minutes=DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES
    )

    float_minutes: Any = 90.7
    snoozed_float = apply_action_hint_snooze(
        seed_counters, code="open_window_cool", now_utc=t0, snooze_minutes=float_minutes
    )
    assert dict(snoozed_float.action_hints.snoozed_until)["open_window_cool"] == t0 + timedelta(
        minutes=90
    )

    for bad_minutes in (True, float("nan"), float("inf")):
        bad_val: Any = bad_minutes
        snoozed_bad = apply_action_hint_snooze(
            seed_counters, code="open_window_cool", now_utc=t0, snooze_minutes=bad_val
        )
        assert dict(snoozed_bad.action_hints.snoozed_until)["open_window_cool"] == t0 + timedelta(
            minutes=DEFAULT_ACTION_HINT_SNOOZE_MINUTES
        )

    # 2) Mismatched naive last_tick_utc vs aware now_utc + active snooze suppresses candidate
    from custom_components.kraut_control.engine import compute_psychrometrics

    snap_tz = _snap(
        now=offset_t0 + timedelta(seconds=600),
        tent_temp=28.5,
        tent_rh=45.0,
        lung_temp=28.0,
        lung_rh=45.0,
        outdoor_temp=18.0,
        outdoor_rh=45.0,
        counters=PersistentCounters(
            last_tick_utc=naive_t0,
            action_hints=ActionHintState(
                snoozed_until=(("open_window_cool", naive_t0 + timedelta(days=3)),),
            ),
        ),
    )
    res_tz_base = TickResult(
        status=ControllerStatus.OUT_OF_RANGE,
        reason_key="out_of_range_too_warm",
        is_lights_on=True,
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        growbox_metrics=compute_psychrometrics(28.5, 45.0, min_dew_point_spread_c=3.5),
        lung_room_metrics=None,
        commands=(),
        safety_events=(),
        counters=snap_tz.counters,
        next_wakeup_utc=t0 + timedelta(minutes=15),
    )
    hints_snoozed, counters_snoozed = compute_action_hints(snap_tz, res_tz_base)
    assert all(h.code != "open_window_cool" for h in hints_snoozed)
    # Snooze horizon is clamped to 24h from now_u on backward clock jumps.
    expected_now = (offset_t0 + timedelta(seconds=600)).astimezone(UTC)
    assert dict(counters_snoozed.action_hints.snoozed_until)["open_window_cool"] == (
        expected_now + timedelta(minutes=DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES)
    )

    # 3) First tick with last_tick_utc=None yields dt=0 and does not persist 0.0 pending timer
    snap_first = _snap(
        now=t0,
        tent_temp=28.5,
        tent_rh=45.0,
        lung_temp=28.0,
        lung_rh=45.0,
        outdoor_temp=18.0,
        outdoor_rh=45.0,
        counters=PersistentCounters(last_tick_utc=None),
    )
    res_first = evaluate_tick(snap_first)
    assert res_first.action_hints == ()
    assert "open_window_cool" not in dict(res_first.counters.action_hints.pending_seconds)

    # 4) Backward clock step on active_since re-anchors since_utc without double-counting
    future_since = t0 + timedelta(hours=2)
    counters_future = PersistentCounters(
        last_tick_utc=t0 - timedelta(seconds=60),
        action_hints=ActionHintState(
            pending_seconds=(("open_window_cool", DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS),),
            active_since=(("open_window_cool", future_since),),
            baseline_error=(("open_window_cool", 4.5),),
            counts=(("open_window_cool", 1),),
        ),
    )
    res_back = evaluate_tick(
        _snap(
            now=t0,
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=28.0,
            lung_rh=45.0,
            outdoor_temp=18.0,
            outdoor_rh=45.0,
            counters=counters_future,
        )
    )
    cool_hints = [h for h in res_back.action_hints if h.code == "open_window_cool"]
    assert len(cool_hints) == 1
    assert cool_hints[0].since_utc == t0
    assert dict(res_back.counters.action_hints.counts)["open_window_cool"] == 1

    # 5) Missing baseline_error on an already-active metric hint seeds baseline & re-anchors since
    counters_no_base = PersistentCounters(
        last_tick_utc=t0 - timedelta(seconds=60),
        action_hints=ActionHintState(
            pending_seconds=(("open_window_cool", DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS),),
            active_since=(("open_window_cool", t0 - timedelta(hours=2)),),
            counts=(("open_window_cool", 1),),
        ),
    )
    res_seed = evaluate_tick(
        _snap(
            now=t0,
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=28.0,
            lung_rh=45.0,
            outdoor_temp=18.0,
            outdoor_rh=45.0,
            counters=counters_no_base,
        )
    )
    cool_seeded = [h for h in res_seed.action_hints if h.code == "open_window_cool"]
    assert len(cool_seeded) == 1
    assert cool_seeded[0].since_utc == t0
    assert dict(res_seed.counters.action_hints.baseline_error)["open_window_cool"] == 4.5

    # 6) Non-metric hint (check_filter) preserves original active_since across subsequent ticks
    t_filter = t0 - timedelta(hours=1)
    counters_filter = PersistentCounters(
        last_tick_utc=t0 - timedelta(seconds=60),
        carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.90,
        action_hints=ActionHintState(
            pending_seconds=(("check_filter", DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS),),
            active_since=(("check_filter", t_filter),),
            counts=(("check_filter", 1),),
        ),
    )
    snap_flt = _snap(now=t0, counters=counters_filter)
    base_flt = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        is_lights_on=True,
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        growbox_metrics=None,
        lung_room_metrics=None,
        commands=(),
        safety_events=(),
        counters=counters_filter,
        next_wakeup_utc=t0 + timedelta(minutes=5),
    )
    flt_hints, flt_counters = compute_action_hints(snap_flt, base_flt)
    assert len(flt_hints) == 1
    assert flt_hints[0].since_utc == t_filter
    assert dict(flt_counters.action_hints.counts)["check_filter"] == 1

    # 7) count_climate_action_hints handles non-climate codes, negative ints, floats, bools, and NaN
    mixed_counts: Any = (
        ("open_window_cool", 3),
        ("open_window_dry", -2),
        ("close_window_heat", 2.9),
        ("open_tent_door_brief", True),
        ("open_window_cool", float("nan")),
        ("check_filter", 99),
    )
    assert count_climate_action_hints(mixed_counts) == 5


def test_excluded_and_held_actuators_and_pre_dark_advisor_tent_door_guard() -> None:
    """Excluded/held-OFF actuators never mask manual hints; pre-dark guard holds in Advisor mode."""
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        PriorityTier,
        TickResult,
        compute_psychrometrics,
    )
    from custom_components.kraut_control.engine.action_hints import compute_action_hints

    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)

    # 1) Excluded exhaust fan and excluded cooler do NOT suppress open_window_cool or tent door
    acts_excluded = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, is_on=False, excluded=True),
        ActuatorStateSnapshot("switch.cool", ActuatorRole.COOLER, is_on=False, excluded=True),
    )
    res_excl, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=21.0,
            lung_rh=45.0,
            outdoor_temp=16.0,
            outdoor_rh=45.0,
            actuators=acts_excluded,
            counters=counters,
        ),
        start=t0,
        ticks=2,
        step_seconds=300,
    )
    assert any(h.code == "open_window_cool" for h in res_excl.action_hints)

    # Without cooler outdoor air, excluded exhaust fan allows open_tent_door_brief when room is cooler
    res_excl_door, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=21.0,
            lung_rh=45.0,
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh", ActuatorRole.EXHAUST_FAN, is_on=False, excluded=True
                ),
            ),
            counters=counters,
        ),
        start=t0,
        ticks=2,
        step_seconds=300,
    )
    assert any(h.code == "open_tent_door_brief" for h in res_excl_door.action_hints)

    # 2) Direct override checks: held-OFF vs held-ON cooler, turn_on=False, and synthetic act=None
    gm_hot = compute_psychrometrics(28.5, 45.0, min_dew_point_spread_c=3.5)
    ready_counters = PersistentCounters(
        last_tick_utc=t0 - timedelta(seconds=600),
        action_hints=ActionHintState(
            pending_seconds=(("open_window_cool", DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS),)
        ),
    )

    def _cool_result(cmds: tuple[ActuatorCommand, ...]) -> TickResult:
        return TickResult(
            status=ControllerStatus.COOLING_ACTIVE,
            reason_key="active_cooling_engaged",
            is_lights_on=True,
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            growbox_metrics=gm_hot,
            lung_room_metrics=None,
            commands=cmds,
            safety_events=(),
            counters=ready_counters,
            next_wakeup_utc=t0 + timedelta(minutes=5),
        )

    # P3 manual hold OFF on cooler + exhaust -> hint still emits!
    held_off_snap = _snap(
        now=t0,
        tent_temp=28.5,
        tent_rh=45.0,
        lung_temp=28.0,
        lung_rh=45.0,
        outdoor_temp=16.0,
        outdoor_rh=45.0,
        actuators=(
            ActuatorStateSnapshot(
                "switch.cool",
                ActuatorRole.COOLER,
                is_on=False,
                manual_hold_until=t0 + timedelta(minutes=20),
            ),
            ActuatorStateSnapshot(
                "fan.exh",
                ActuatorRole.EXHAUST_FAN,
                is_on=False,
                manual_hold_until=t0 + timedelta(minutes=20),
            ),
        ),
        counters=ready_counters,
    )
    hints_held_off, _ = compute_action_hints(
        held_off_snap,
        _cool_result(
            (
                ActuatorCommand(
                    "switch.cool", ActuatorRole.COOLER, turn_on=True, reason_key="cooling"
                ),
                ActuatorCommand(
                    "fan.exh",
                    ActuatorRole.EXHAUST_FAN,
                    turn_on=True,
                    level_pct=80.0,
                    reason_key="passive_exhaust_cooling",
                ),
            )
        ),
    )
    assert any(h.code == "open_window_cool" for h in hints_held_off)

    # P3 manual hold ON on cooler -> axis is handled, suppresses open_window_cool
    held_on_snap = _snap(
        now=t0,
        tent_temp=28.5,
        tent_rh=45.0,
        lung_temp=28.0,
        lung_rh=45.0,
        outdoor_temp=16.0,
        outdoor_rh=45.0,
        actuators=(
            ActuatorStateSnapshot(
                "switch.cool",
                ActuatorRole.COOLER,
                is_on=True,
                manual_hold_until=t0 + timedelta(minutes=20),
            ),
        ),
        counters=ready_counters,
    )
    hints_held_on, _ = compute_action_hints(
        held_on_snap,
        _cool_result(
            (
                ActuatorCommand(
                    "switch.cool", ActuatorRole.COOLER, turn_on=True, reason_key="cooling"
                ),
            )
        ),
    )
    assert all(h.code != "open_window_cool" for h in hints_held_on)

    # Synthetic command without matching actuator snapshot (act is None) & turn_on=False
    synth_snap = _snap(
        now=t0,
        tent_temp=28.5,
        tent_rh=45.0,
        lung_temp=28.0,
        lung_rh=45.0,
        outdoor_temp=16.0,
        outdoor_rh=45.0,
        actuators=(),
        counters=ready_counters,
    )
    hints_synth_off, _ = compute_action_hints(
        synth_snap,
        _cool_result(
            (ActuatorCommand("switch.cool", ActuatorRole.COOLER, turn_on=False, reason_key="idle"),)
        ),
    )
    assert any(h.code == "open_window_cool" for h in hints_synth_off)

    hints_synth_on, _ = compute_action_hints(
        synth_snap,
        _cool_result(
            (
                ActuatorCommand(
                    "switch.cool", ActuatorRole.COOLER, turn_on=True, reason_key="cooling"
                ),
            )
        ),
    )
    assert all(h.code != "open_window_cool" for h in hints_synth_on)

    # 3) Advisor mode during guarded flowering pre-dark purge (status=ADVISOR_OBSERVING)
    # MUST still block open_tent_door_brief right before flowering lights-off!
    res_adv_pre_dark, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(17, 50),  # 10 min before 18:00 dark period
            phase=GrowthPhase.LATE_FLOWER,
            mode=OperatingMode.ADVISOR,
            tent_temp=28.5,
            tent_rh=45.0,
            lung_temp=20.0,
            lung_rh=40.0,
            counters=counters,
        ),
        start=datetime(2026, 7, 1, 17, 45, tzinfo=UTC),
        ticks=2,
        step_seconds=300,
    )
    assert res_adv_pre_dark.status is ControllerStatus.ADVISOR_OBSERVING
    assert all(h.code != "open_tent_door_brief" for h in res_adv_pre_dark.action_hints)

    # 4) Non-flowering phase (Seedling: dark_period_light_leak_guard=False) allows drying door hint
    res_seedling_door, _ = _run_ticks(
        lambda *, now, counters: _snap(
            now=now,
            local_time=time(12, 0),
            phase=GrowthPhase.SEEDLING,  # target RH 65-75%, no dark leak guard
            tent_temp=24.0,
            tent_rh=85.0,  # rh_excess = 10% >= 8%
            lung_temp=24.0,
            lung_rh=45.0,  # room drier -> room_ah_delta_g_m3
            counters=counters,
            config=ControllerConfig(lights_on_time=time(6, 0), carbon_filter_installed=False),
        ),
        start=t0,
        ticks=2,
        step_seconds=300,
    )
    door_dry = [h for h in res_seedling_door.action_hints if h.code == "open_tent_door_brief"]
    assert len(door_dry) == 1
    assert door_dry[0].expected_benefit_key == "room_ah_delta_g_m3"


def test_stratified_mold_non_finite_telemetry_tank_pairs_and_irrigation_merges() -> None:
    """Verify stratified mold, non-finite telemetry guards, tank pairs, and irrigation merges."""
    from dataclasses import replace

    from custom_components.kraut_control.engine import (
        PriorityTier,
        TickResult,
        compute_psychrometrics,
    )
    from custom_components.kraut_control.engine.action_hints import compute_action_hints
    from custom_components.kraut_control.engine.models import (
        ActionHint,
        PsychrometricMetrics,
        SafetyEvent,
    )

    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)

    # 1) Stratified lower-canopy mold_relative_humidity_pct triggers warning open_window_dry
    # even while fused tent_rh is in-band and Lung-Room quiet hours are active!
    quiet_cfg = ControllerConfig(
        lights_on_time=time(6, 0),
        carbon_filter_installed=False,
        lung_room_quiet_hours_enabled=True,
        lung_room_quiet_hours_start=time(22, 0),
        lung_room_quiet_hours_end=time(7, 0),
    )
    strat_snap = _snap(
        now=datetime(2026, 7, 1, 23, 0, tzinfo=UTC),
        local_time=time(23, 0),
        phase=GrowthPhase.LATE_FLOWER,  # max RH 52%
        tent_temp=20.0,
        tent_rh=50.0,  # fused RH in-band
        lung_temp=20.0,
        lung_rh=50.0,
        outdoor_temp=10.0,
        outdoor_rh=45.0,
        config=quiet_cfg,
        counters=PersistentCounters(
            last_tick_utc=datetime(2026, 7, 1, 22, 50, tzinfo=UTC),
            action_hints=ActionHintState(
                pending_seconds=(("open_window_dry", DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS),)
            ),
        ),
    )
    strat_snap = replace(
        strat_snap,
        growbox=replace(strat_snap.growbox, mold_relative_humidity_pct=62.0),
    )
    res_strat = evaluate_tick(strat_snap)
    strat_dry = [h for h in res_strat.action_hints if h.code == "open_window_dry"]
    assert len(strat_dry) == 1
    assert strat_dry[0].severity == "warning"
    assert dict(res_strat.counters.action_hints.baseline_error)["open_window_dry"] == 10.0

    # 2) Non-finite growbox_metrics and thermal_temperature_c / outdoor_temp never crash or leak Inf
    nan_metrics = PsychrometricMetrics(
        air_temp_c=float("nan"),
        relative_humidity_pct=50.0,
        leaf_temp_c=23.0,
        saturation_vapor_pressure_air_kpa=3.0,
        actual_vapor_pressure_kpa=1.5,
        air_vpd_kpa=1.5,
        leaf_vpd_kpa=1.2,
        dew_point_c=14.0,
        air_dew_point_spread_c=10.0,
        leaf_dew_point_spread_c=9.0,
        absolute_humidity_g_m3=11.0,
        condensation_risk=False,
    )
    snap_inf = _snap(
        now=t0,
        tent_temp=18.0,
        tent_rh=45.0,
        lung_temp=18.0,
        lung_rh=45.0,
        window_open=True,
        outdoor_temp=float("-inf"),
        outdoor_rh=50.0,
        counters=PersistentCounters(
            last_tick_utc=t0 - timedelta(seconds=600),
            action_hints=ActionHintState(
                pending_seconds=(("close_window_heat", DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS),)
            ),
        ),
    )
    snap_inf = replace(
        snap_inf, growbox=replace(snap_inf.growbox, thermal_temperature_c=float("inf"))
    )
    nan_res = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        is_lights_on=True,
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        growbox_metrics=nan_metrics,
        lung_room_metrics=None,
        commands=(),
        safety_events=(),
        counters=snap_inf.counters,
        next_wakeup_utc=t0 + timedelta(minutes=5),
    )
    assert compute_action_hints(snap_inf, nan_res)[0] == ()

    # With valid metrics, Inf thermal_temperature_c falls back cleanly and -Inf outdoor_temp is ignored
    gm_cold = compute_psychrometrics(18.0, 45.0, min_dew_point_spread_c=3.5)
    valid_cold_res = replace(nan_res, growbox_metrics=gm_cold)
    cold_hints, _ = compute_action_hints(snap_inf, valid_cold_res)
    close_h = [h for h in cold_hints if h.code == "close_window_heat"]
    assert len(close_h) == 1
    assert close_h[0].expected_benefit_key is None
    assert close_h[0].expected_delta is None

    # Tiny positive temp difference rounding to 0.0 keeps benefit_key and delta consistently None
    snap_tiny = _snap(
        now=t0,
        tent_temp=18.0,
        tent_rh=45.0,
        lung_temp=18.0,
        lung_rh=45.0,
        window_open=True,
        outdoor_temp=17.98,
        outdoor_rh=45.0,
        counters=snap_inf.counters,
    )
    tiny_hints, _ = compute_action_hints(
        snap_tiny, replace(valid_cold_res, counters=snap_tiny.counters)
    )
    tiny_close = [h for h in tiny_hints if h.code == "close_window_heat"]
    assert len(tiny_close) == 1
    assert tiny_close[0].expected_benefit_key is None
    assert tiny_close[0].expected_delta is None

    # 3) Tank events: dehumidifier-only, both, and active count/since preservation across FAULT_EMPTY_TANK
    hum_ev = SafetyEvent(
        code="humidifier_tank_empty_or_idle",
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        message_key="humidifier_tank_empty_or_idle",
    )
    dehum_ev = SafetyEvent(
        code="dehumidifier_tank_empty_or_idle",
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        message_key="dehumidifier_tank_empty_or_idle",
    )
    c_tank_init = PersistentCounters(
        last_tick_utc=t0 - timedelta(seconds=120),
        action_hints=ActionHintState(
            pending_seconds=(
                ("refill_or_empty_appliance", DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS),
                ("open_window_cool", 300.0),
            ),
            baseline_error=(("refill_or_empty_appliance", 1.5),),
        ),
    )
    snap_tank = _snap(now=t0, counters=c_tank_init)
    res_dehum = TickResult(
        status=ControllerStatus.DEHUMIDIFYING,
        reason_key="mold_ceiling_guard",
        is_lights_on=True,
        active_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        growbox_metrics=None,
        lung_room_metrics=None,
        commands=(),
        safety_events=(dehum_ev,),
        counters=c_tank_init,
        next_wakeup_utc=t0 + timedelta(minutes=5),
    )
    h_dehum, c_after_dehum = compute_action_hints(snap_tank, res_dehum)
    assert len(h_dehum) == 1
    assert h_dehum[0].detail_target == "dehumidifier"
    assert dict(c_after_dehum.action_hints.counts)["refill_or_empty_appliance"] == 1
    # Missing open_window_cool decayed at 2x speed (300 - 2*120 = 60.0s remaining).
    assert dict(c_after_dehum.action_hints.pending_seconds)["open_window_cool"] == 60.0

    # Both humidifier + dehumidifier empty -> detail_target="both"
    h_both, _ = compute_action_hints(
        snap_tank, replace(res_dehum, safety_events=(hum_ev, dehum_ev))
    )
    assert len(h_both) == 1
    assert h_both[0].detail_target == "both"

    # Toggle to FAULT_EMPTY_TANK preserves pending, active_since, and baseline_error,
    # so toggling back to DEHUMIDIFYING does NOT bump count or reset since_utc!
    c_with_base = replace(
        c_after_dehum,
        last_tick_utc=t0,
        action_hints=replace(
            c_after_dehum.action_hints,
            baseline_error=(("refill_or_empty_appliance", 1.5),),
        ),
    )
    t1 = t0 + timedelta(minutes=2)
    h_masked, c_masked = compute_action_hints(
        _snap(now=t1, counters=c_with_base),
        replace(res_dehum, status=ControllerStatus.FAULT_EMPTY_TANK, counters=c_with_base),
    )
    assert h_masked == ()
    assert dict(c_masked.action_hints.active_since)["refill_or_empty_appliance"] == t0
    assert dict(c_masked.action_hints.baseline_error)["refill_or_empty_appliance"] == 1.5
    assert dict(c_masked.action_hints.pending_seconds)["refill_or_empty_appliance"] == (
        DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS
    )

    t2 = t1 + timedelta(minutes=2)
    h_return, c_return = compute_action_hints(
        _snap(now=t2, counters=replace(c_masked, last_tick_utc=t1)),
        replace(res_dehum, counters=c_masked),
    )
    assert len(h_return) == 1
    assert h_return[0].since_utc == t0
    assert dict(c_return.action_hints.counts)["refill_or_empty_appliance"] == 1

    # 4) Irrigation hint merges: NaN/Inf deficits, blank names, DRYING/STANDBY/empty, idempotency,
    #    preserved climate snoozes, and temporary-suppression stripping.
    c_irr = PersistentCounters(
        last_tick_utc=t0 - timedelta(seconds=600),
        action_hints=ActionHintState(
            snoozed_until=(
                ("open_window_cool", t0 + timedelta(hours=1)),
                ("open_window_dry", t0 - timedelta(minutes=1)),
            ),
        ),
    )
    snap_irr = _snap(now=t0, counters=c_irr)
    base_irr = evaluate_tick(snap_irr)
    irr_zones = (
        IrrigationHintZone(
            zone_id="z_nan",
            name="  ",
            locked=False,
            needs_manual_watering=True,
            vwc_deficit_pct=float("nan"),
        ),
        IrrigationHintZone(
            zone_id="z_inf",
            name="Pot B",
            locked=False,
            needs_manual_watering=True,
            vwc_deficit_pct=float("inf"),
        ),
        IrrigationHintZone(
            zone_id="z_tiny",
            name="Pot C",
            locked=False,
            needs_manual_watering=True,
            vwc_deficit_pct=0.02,
        ),
    )
    merged1 = apply_irrigation_action_hints(snap_irr, base_irr, irr_zones)
    water = [h for h in merged1.action_hints if h.code == "water_manually"]
    assert len(water) == 1
    assert water[0].severity == "info"
    assert water[0].detail_target == "Pot B, Pot C"
    assert water[0].expected_benefit_key is None
    assert water[0].expected_delta is None
    assert "open_window_cool" in dict(merged1.counters.action_hints.snoozed_until)
    assert "open_window_dry" not in dict(merged1.counters.action_hints.snoozed_until)

    # Idempotent second merge returns identical object
    assert apply_irrigation_action_hints(snap_irr, merged1, irr_zones) is merged1

    # DRYING phase, STANDBY mode, and non-dry zones suppress water_manually
    snap_drying = _snap(now=t0, phase=GrowthPhase.DRYING, counters=c_irr)
    res_drying = apply_irrigation_action_hints(snap_drying, evaluate_tick(snap_drying), irr_zones)
    assert all(h.code != "water_manually" for h in res_drying.action_hints)

    snap_standby = _snap(now=t0, mode=OperatingMode.STANDBY, counters=c_irr)
    res_standby = apply_irrigation_action_hints(
        snap_standby, evaluate_tick(snap_standby), irr_zones
    )
    assert all(h.code != "water_manually" for h in res_standby.action_hints)

    res_no_dry = apply_irrigation_action_hints(
        snap_irr,
        base_irr,
        (IrrigationHintZone(zone_id="z_ok", name="Pot OK", needs_manual_watering=False),),
    )
    assert all(h.code != "water_manually" for h in res_no_dry.action_hints)

    # Temporary suppression strips any pre-attached water_manually hint and freezes counters
    paused_with_water = replace(
        merged1,
        status=ControllerStatus.PAUSED_DOOR_OPEN,
        action_hints=(ActionHint(code="water_manually", severity="warning"),),
    )
    stripped_paused = apply_irrigation_action_hints(snap_irr, paused_with_water, irr_zones)
    assert stripped_paused.action_hints == ()
    assert stripped_paused.counters.action_hints == snap_irr.counters.action_hints
