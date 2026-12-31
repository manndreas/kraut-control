"""Tests for gradual lights-on shift and per-run phase-duration plan."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from datetime import UTC, datetime, time, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LIGHTS_ON_TIME,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    DOMAIN,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
    SERVICE_SET_PHASE_PLAN,
    SERVICE_SHIFT_LIGHTS_ON_TIME,
    SERVICE_START_NEW_RUN,
    STORAGE_MINOR_VERSION,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    EnergyForecastInputs,
    GeneticsType,
    GrowthPhase,
    IrrigationMode,
    IrrigationZonePersistentState,
    LightsOnShiftState,
    OperatingMode,
    PersistentCounters,
    SubstrateType,
    ZoneEnvironment,
    ZoneKind,
    advance_lights_on_shift,
    create_lights_on_shift,
    default_phase_plan_days,
    estimate_remaining_run_days,
    evaluate_effective_photoperiod,
    evaluate_tick,
    is_phase_plan_due,
    project_run_electricity_cost,
    resolve_effective_targets,
    resolve_phase_plan_days,
)
from custom_components.kraut_control.engine.photoperiod import (
    add_minutes_to_time,
    signed_shortest_minutes_delta,
)
from custom_components.kraut_control.frontend.widgets import (
    build_climate_targets_response,
    build_growbox_overview_response,
    build_irrigation_overview_response,
    build_light_cycle_response,
    build_run_overview_response,
    build_settings_catalog_response,
)
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.runs.lifecycle import apply_finish_run, apply_start_new_run

from ._helpers import make_growbox_entry, make_tick, status_entity_id


@dataclass(frozen=True, slots=True)
class _ShiftSimulationResult:
    """Observed light/dark cycle durations and completion state across a multi-day shift."""

    completed_at: time | None
    final_shift: LightsOnShiftState | None
    dark_durations_h: tuple[float, ...]
    light_durations_h: tuple[float, ...]


def _simulate_shift_schedule(
    *,
    start_local: datetime,
    initial_lights_on: time,
    shift: LightsOnShiftState,
    phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    days: int = 5,
    step_minutes: int = 15,
) -> _ShiftSimulationResult:
    """Simulate ``days`` of pure ``evaluate_tick`` steps in physical UTC time."""
    tz = start_local.tzinfo
    assert tz is not None
    targets = resolve_effective_targets(phase, genetics=genetics)
    cfg = ControllerConfig(lights_on_time=initial_lights_on)
    counters = PersistentCounters(lights_on_shift=shift)
    prev_on: bool | None = None
    period_start_utc: datetime | None = None
    completed_at: time | None = None
    dark_durations_h: list[float] = []
    light_durations_h: list[float] = []

    # Advance in UTC and project to local tz so DST transitions reflect real elapsed durations.
    cursor_utc = start_local.astimezone(UTC)
    total_ticks = (days * 24 * 60) // step_minutes
    for _ in range(total_ticks):
        cursor_local = cursor_utc.astimezone(tz)
        snap = make_tick(
            cursor_utc,
            local_time=cursor_local.time(),
            targets=targets,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    actuator_id="light.grow",
                    role=ActuatorRole.GROW_LIGHT,
                    is_on=bool(prev_on),
                ),
            ),
            counters=counters,
            config=cfg,
            local_dt=cursor_local,
        )
        res = evaluate_tick(snap)
        light_cmd = next(c for c in res.commands if c.role is ActuatorRole.GROW_LIGHT)
        assert light_cmd.turn_on is res.is_lights_on
        counters = res.counters
        if res.completed_lights_on_time is not None:
            completed_at = res.completed_lights_on_time
            cfg = ControllerConfig(lights_on_time=completed_at)
        if prev_on is not None and res.is_lights_on != prev_on:
            if period_start_utc is not None:
                duration_h = (cursor_utc - period_start_utc).total_seconds() / 3600.0
                if prev_on:
                    light_durations_h.append(duration_h)
                else:
                    dark_durations_h.append(duration_h)
            period_start_utc = cursor_utc
        prev_on = res.is_lights_on
        cursor_utc += timedelta(minutes=step_minutes)

    return _ShiftSimulationResult(
        completed_at=completed_at,
        final_shift=counters.lights_on_shift,
        dark_durations_h=tuple(dark_durations_h),
        light_durations_h=tuple(light_durations_h),
    )


def test_shortest_delta_and_time_wrap_across_midnight() -> None:
    """Shortest signed delta wraps across midnight and breaks 12h ties toward +720 (later)."""
    assert signed_shortest_minutes_delta(time(6, 0), time(6, 0)) == 0
    assert signed_shortest_minutes_delta(time(6, 0), time(8, 0)) == 120
    assert signed_shortest_minutes_delta(time(6, 0), time(4, 0)) == -120
    assert signed_shortest_minutes_delta(time(22, 0), time(2, 0)) == 240
    assert signed_shortest_minutes_delta(time(2, 0), time(22, 0)) == -240
    assert signed_shortest_minutes_delta(time(6, 0), time(18, 0)) == 720
    assert signed_shortest_minutes_delta(time(18, 0), time(6, 0)) == 720
    assert signed_shortest_minutes_delta(time(6, 0), time(17, 59)) == 719
    assert signed_shortest_minutes_delta(time(6, 0), time(18, 1)) == -719
    assert add_minutes_to_time(time(23, 45), 30) == time(0, 15)
    assert add_minutes_to_time(time(0, 15), -30) == time(23, 45)

    # Sub-minute seconds/microseconds are normalized to clean HH:MM boundaries on creation.
    sub_min = create_lights_on_shift(
        current_time=time(6, 0, 45, 500_000),
        target_time=time(7, 0, 59, 999_999),
        max_minutes_per_day=30,
        hours_on=12.0,
        now_utc=datetime(2026, 6, 1, 10, 0, tzinfo=UTC),
    )
    assert sub_min is not None
    assert sub_min.start_time == time(6, 0)
    assert sub_min.current_time == time(6, 0)
    assert sub_min.target_time == time(7, 0)


def test_gradual_shift_later_extends_darkness_and_completes_in_flowering() -> None:
    """Shifting later (06:00 -> 08:00, 30 min/day) extends every flowering dark period to 12.5h."""
    tz = ZoneInfo("Europe/Berlin")
    start_local = datetime(2026, 6, 1, 10, 0, tzinfo=tz)
    start_utc = start_local.astimezone(UTC)
    shift = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(8, 0),
        max_minutes_per_day=30,
        hours_on=12.0,
        lock_light_off=False,
        now_utc=start_utc,
        local_dt=start_local,
    )
    assert shift is not None
    assert shift.step_direction == 1
    assert shift.total_steps == 4
    assert shift.completed_steps == 0
    assert shift.next_step_at_utc == datetime(2026, 6, 2, 6, 0, tzinfo=tz).astimezone(UTC)

    # During dark ahead of step 1 (2026-06-02 02:00), next transition already projects 06:30.
    dark_local = datetime(2026, 6, 2, 2, 0, tzinfo=tz)
    win, next_tr, eff_on, eff_h = evaluate_effective_photoperiod(
        local_time=dark_local.time(),
        base_lights_on_time=time(6, 0),
        shift=shift,
        hours_on=12.0,
        local_dt=dark_local,
        now_utc=dark_local.astimezone(UTC),
    )
    assert win.is_lights_on is False
    assert eff_on == time(6, 0)
    assert eff_h == 12.0
    assert next_tr == datetime(2026, 6, 2, 6, 30, tzinfo=tz).astimezone(UTC)

    # Simulate 5 days at 15-minute resolution through pure evaluate_tick: verify zero shortened
    # dark periods (< 12h), four separate 12.5h nights (strictly 1 step/day), and completion.
    sim = _simulate_shift_schedule(
        start_local=start_local,
        initial_lights_on=time(6, 0),
        shift=shift,
    )
    assert sim.completed_at == time(8, 0)
    assert sim.final_shift is None
    assert sim.dark_durations_h == (12.5, 12.5, 12.5, 12.5, 12.0)
    assert sim.light_durations_h == (12.0, 12.0, 12.0, 12.0)

    # Outage guard: if a later step fires 23h50m late right before today's new_current (06:30),
    # the next step must still wait for the following day (>= 12h away), not 40 min later.
    outage_shift = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(8, 0),
        max_minutes_per_day=30,
        hours_on=12.0,
        lock_light_off=False,
        now_utc=datetime(2026, 6, 1, 10, 0, tzinfo=tz).astimezone(UTC),
        local_dt=datetime(2026, 6, 1, 10, 0, tzinfo=tz),
    )
    assert outage_shift is not None
    late_local = datetime(2026, 6, 3, 5, 50, tzinfo=tz)
    late_utc = late_local.astimezone(UTC)
    after_late, comp_late = advance_lights_on_shift(
        outage_shift,
        now_utc=late_utc,
        local_dt=late_local,
        hours_on=12.0,
    )
    assert comp_late is None
    assert after_late is not None
    assert after_late.current_time == time(6, 30)
    assert after_late.next_step_at_utc is not None
    assert after_late.next_step_at_utc == datetime(2026, 6, 4, 6, 30, tzinfo=tz).astimezone(UTC)


def test_gradual_shift_earlier_shortens_light_preserves_full_12h_dark_and_purge() -> None:
    """Shifting earlier (06:00 -> 04:00, 30 min/day) shortens light to 11.5h so dark stays 12.0h."""
    tz = ZoneInfo("Europe/Berlin")
    start_local = datetime(2026, 6, 1, 10, 0, tzinfo=tz)
    shift = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(4, 0),
        max_minutes_per_day=30,
        hours_on=12.0,
        lock_light_off=False,
        now_utc=start_local.astimezone(UTC),
        local_dt=start_local,
    )
    assert shift is not None
    assert shift.step_direction == -1
    assert shift.total_steps == 4
    # First shortened lights-off fires today at 17:30 (11.5h after 06:00).
    assert shift.next_step_at_utc == datetime(2026, 6, 1, 17, 30, tzinfo=tz).astimezone(UTC)

    # At 17:15 (15 min before shortened 17:30 cutoff), P2 pre-dark purge must already be active!
    purge_local = datetime(2026, 6, 1, 17, 15, tzinfo=tz)
    win, next_tr, eff_on, eff_h = evaluate_effective_photoperiod(
        local_time=purge_local.time(),
        base_lights_on_time=time(6, 0),
        shift=shift,
        hours_on=12.0,
        pre_dark_purge_minutes=20.0,
        local_dt=purge_local,
        now_utc=purge_local.astimezone(UTC),
    )
    assert win.is_lights_on is True
    assert win.in_pre_dark_purge is True
    assert eff_on == time(6, 0)
    assert eff_h == pytest.approx(11.5)
    assert next_tr == datetime(2026, 6, 1, 17, 30, tzinfo=tz).astimezone(UTC)

    # Simulate 5 days at 15-minute resolution: verify dark stays 12.0h, light shortens to 11.5h,
    # and the shift completes cleanly at 04:00.
    sim = _simulate_shift_schedule(
        start_local=start_local,
        initial_lights_on=time(6, 0),
        shift=shift,
    )
    assert sim.completed_at == time(4, 0)
    assert sim.final_shift is None
    assert sim.dark_durations_h == (12.0, 12.0, 12.0, 12.0, 12.0)
    assert sim.light_durations_h == (11.5, 11.5, 11.5, 12.0)


def test_shift_edge_cases_midnight_deferral_outage_and_small_hours() -> None:
    """Midnight crossings, late-day earlier deferral, multi-day outage single-stepping & edge cases."""
    tz = ZoneInfo("Europe/Berlin")
    # 1) Starting an earlier shift too close to shortened cutoff (17:20 vs 17:30 with 20m purge)
    # defers first step to tomorrow's 17:30 so sunset/purge is never abruptly skipped.
    late_local = datetime(2026, 6, 1, 17, 20, tzinfo=tz)
    deferred = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(5, 0),
        max_minutes_per_day=30,
        hours_on=12.0,
        now_utc=late_local.astimezone(UTC),
        local_dt=late_local,
        pre_dark_purge_minutes=20.0,
    )
    assert deferred is not None
    assert deferred.next_step_at_utc == datetime(2026, 6, 2, 17, 30, tzinfo=tz).astimezone(UTC)

    # 2) Crossing midnight earlier (00:15 -> 23:45) and later (23:45 -> 00:15)
    mid_utc = datetime(2026, 6, 1, 2, 0, tzinfo=UTC)
    s_back = create_lights_on_shift(
        current_time=time(0, 15),
        target_time=time(23, 45),
        max_minutes_per_day=30,
        hours_on=12.0,
        now_utc=mid_utc,
    )
    assert s_back is not None
    assert s_back.step_direction == -1
    assert s_back.total_steps == 1
    done_shift, done_time = advance_lights_on_shift(
        s_back,
        now_utc=datetime(2026, 6, 1, 11, 45, tzinfo=UTC),
        hours_on=12.0,
    )
    assert done_shift is None
    assert done_time == time(23, 45)

    # 3) Multi-day outage advances AT MOST one step per tick (never jumps multiple days at once).
    s_multi = create_lights_on_shift(
        current_time=time(23, 30),
        target_time=time(1, 0),
        max_minutes_per_day=30,
        hours_on=12.0,
        now_utc=datetime(2026, 6, 1, 10, 0, tzinfo=UTC),
    )
    assert s_multi is not None
    assert s_multi.step_direction == 1
    assert s_multi.total_steps == 3
    after_outage, completed = advance_lights_on_shift(
        s_multi,
        now_utc=datetime(2026, 6, 5, 10, 0, tzinfo=UTC),
        hours_on=12.0,
    )
    assert completed is None
    assert after_outage is not None
    assert after_outage.current_time == time(0, 0)
    assert after_outage.completed_steps == 1
    assert after_outage.next_step_at_utc == datetime(2026, 6, 6, 0, 0, tzinfo=UTC)

    # 4) Same target returns None; None/pre-deadline advance is no-op; missing next_step_at_utc
    #    recovers; already-equal completes.
    assert (
        create_lights_on_shift(
            current_time=time(6, 0),
            target_time=time(6, 0),
            now_utc=mid_utc,
        )
        is None
    )
    assert advance_lights_on_shift(None, now_utc=mid_utc, hours_on=12.0) == (None, None)
    unchanged, comp_early = advance_lights_on_shift(
        s_multi,
        now_utc=datetime(2026, 6, 1, 23, 29, tzinfo=UTC),
        hours_on=12.0,
    )
    assert unchanged == s_multi
    assert comp_early is None

    missing_ts = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(6, 0),
        target_time=time(7, 0),
        next_step_at_utc=None,
    )
    repaired, comp = advance_lights_on_shift(missing_ts, now_utc=mid_utc, hours_on=12.0)
    assert comp is None
    assert repaired is not None
    assert repaired.next_step_at_utc == datetime(2026, 6, 1, 6, 0, tzinfo=UTC)

    already_done = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(7, 0),
        target_time=time(7, 0),
    )
    done_s, done_t = advance_lights_on_shift(already_done, now_utc=mid_utc, hours_on=12.0)
    assert done_s is None and done_t == time(7, 0)

    # 5) Step cap clamps to [MIN, MAX]; small hours_on (1.5h) clamps earlier step to keep >= 60m
    #    light; locked-off and continuous 24/0 shifts step cleanly at next lights-on boundary.
    s_min_cap = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(6, 20),
        max_minutes_per_day=1,
        hours_on=12.0,
        now_utc=mid_utc,
    )
    assert s_min_cap is not None
    assert s_min_cap.max_minutes_per_day == MIN_LIGHTS_ON_SHIFT_STEP_MINUTES
    assert s_min_cap.total_steps == 4

    s_max_cap = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(10, 0),
        max_minutes_per_day=300,
        hours_on=12.0,
        now_utc=mid_utc,
    )
    assert s_max_cap is not None
    assert s_max_cap.max_minutes_per_day == MAX_LIGHTS_ON_SHIFT_STEP_MINUTES
    assert s_max_cap.total_steps == 2

    s_small = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(4, 0),
        max_minutes_per_day=120,
        hours_on=1.5,
        now_utc=datetime(2026, 6, 1, 6, 5, tzinfo=UTC),
    )
    assert s_small is not None
    assert s_small.total_steps == 4  # 120 min / 30 min max cut per day
    s_locked = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(8, 0),
        max_minutes_per_day=60,
        hours_on=0.0,
        lock_light_off=True,
        now_utc=mid_utc,
    )
    assert s_locked is not None
    assert s_locked.step_direction == 1
    assert s_locked.total_steps == 2
    assert s_locked.next_step_at_utc == datetime(2026, 6, 1, 6, 0, tzinfo=UTC)

    s_24h_earlier = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(5, 0),
        max_minutes_per_day=30,
        hours_on=24.0,
        now_utc=mid_utc,
    )
    assert s_24h_earlier is not None
    assert s_24h_earlier.step_direction == -1
    assert s_24h_earlier.total_steps == 2
    assert s_24h_earlier.next_step_at_utc == datetime(2026, 6, 1, 6, 0, tzinfo=UTC)


def test_phase_plan_defaults_custom_overrides_due_logic_and_forecast() -> None:
    """Phase-duration plans derive defaults, validate overrides, compute due, and feed forecasts."""
    photo_def = default_phase_plan_days(GeneticsType.PHOTOPERIOD)
    auto_def = default_phase_plan_days(GeneticsType.AUTOFLOWER)
    assert sum(photo_def.values()) == 112
    assert sum(auto_def.values()) == 89

    resolved = resolve_phase_plan_days(
        GeneticsType.PHOTOPERIOD,
        {"early_veg": 28, "invalid_phase": 10, "drying": 0, "stretch": 999},
    )
    assert resolved[GrowthPhase.EARLY_VEG] == 28
    assert resolved[GrowthPhase.DRYING] == 14
    assert resolved[GrowthPhase.STRETCH] == 20
    # Default 14-day drying plan aligns with the 10–14 d 60/60 equilibrium band (no alarm on day 11)
    assert is_phase_plan_due(
        active_phase=GrowthPhase.DRYING,
        phase_day=11,
        genetics=GeneticsType.PHOTOPERIOD,
    ) == (False, 14)
    assert is_phase_plan_due(
        active_phase=GrowthPhase.DRYING,
        phase_day=15,
        genetics=GeneticsType.PHOTOPERIOD,
    ) == (True, 14)

    # 1-indexed phase_day: day == planned is still inside planned days; day > planned is due.
    assert is_phase_plan_due(
        active_phase=GrowthPhase.EARLY_VEG,
        phase_day=15,
        genetics=GeneticsType.PHOTOPERIOD,
    ) == (False, 15)
    assert is_phase_plan_due(
        active_phase=GrowthPhase.EARLY_VEG,
        phase_day=16,
        genetics=GeneticsType.PHOTOPERIOD,
    ) == (True, 15)
    assert is_phase_plan_due(
        active_phase=GrowthPhase.EARLY_VEG,
        phase_day=20,
        genetics=GeneticsType.PHOTOPERIOD,
        custom_plan={"early_veg": 25},
    ) == (False, 25)
    assert is_phase_plan_due(
        active_phase=GrowthPhase.CURING,
        phase_day=50,
        genetics=GeneticsType.PHOTOPERIOD,
    ) == (False, None)

    # Custom phase plan flows into estimate_remaining_run_days & project_run_electricity_cost.
    rem_default = estimate_remaining_run_days(
        GrowthPhase.EARLY_VEG, GeneticsType.PHOTOPERIOD, phase_day=1
    )
    rem_custom = estimate_remaining_run_days(
        GrowthPhase.EARLY_VEG,
        GeneticsType.PHOTOPERIOD,
        phase_day=1,
        phase_plan={"early_veg": 25},
    )
    assert rem_custom == rem_default + 10
    proj_def = project_run_electricity_cost(
        EnergyForecastInputs(
            current_energy_kwh=20.0,
            elapsed_hours=48.0,
            price_per_kwh=0.30,
            phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
        )
    )
    proj_custom = project_run_electricity_cost(
        EnergyForecastInputs(
            current_energy_kwh=20.0,
            elapsed_hours=48.0,
            price_per_kwh=0.30,
            phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            phase_plan={"early_veg": 25},
        )
    )
    assert proj_def is not None and proj_custom is not None
    assert proj_custom.assumed_remaining_days == proj_def.assumed_remaining_days + 10
    assert proj_custom.projected_total_cost > proj_def.projected_total_cost


def test_store_lights_on_shift_and_phase_plan_roundtrip() -> None:
    """Shift & phase-plan fields roundtrip cleanly and handle missing/corrupt payloads."""
    assert STORAGE_MINOR_VERSION >= 3
    now = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(6, 30),
        target_time=time(8, 0),
        max_minutes_per_day=30,
        step_direction=1,
        next_step_at_utc=datetime(2026, 6, 2, 6, 30, tzinfo=UTC),
        total_steps=4,
        completed_steps=1,
    )
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        operating_mode=OperatingMode.AUTOPILOT,
        counters=PersistentCounters(
            run_started_at=now - timedelta(days=5),
            phase_started_at=now - timedelta(days=5),
            lights_on_shift=shift,
        ),
        current_run_phase_plan={"early_veg": 24, "drying": 10},
    )
    raw = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(raw)
    assert reloaded.counters.lights_on_shift == shift
    assert reloaded.current_run_phase_plan == {"early_veg": 24, "drying": 10}

    # Missing shift/plan keys load cleanly; corrupt fields fall back safely.
    stripped = {
        **raw,
        "counters": {k: v for k, v in raw["counters"].items() if k != "lights_on_shift"},
    }
    stripped.pop("current_run_phase_plan", None)
    stripped_loaded = StoredGrowboxState.from_dict(stripped)
    assert stripped_loaded.counters.lights_on_shift is None
    assert stripped_loaded.current_run_phase_plan == {}

    corrupt_raw = {
        **raw,
        "counters": {
            **raw["counters"],
            "lights_on_shift": {"start_time": "bad", "current_time": None},
        },
        "current_run_phase_plan": {"early_veg": True, "late_veg": -5, "unknown": 12, "drying": 9},
    }
    corrupt_loaded = StoredGrowboxState.from_dict(corrupt_raw)
    assert corrupt_loaded.counters.lights_on_shift is None
    assert corrupt_loaded.current_run_phase_plan == {"drying": 9}


async def _setup_schedule_tent(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    *,
    frozen_iso: str = "2026-06-15T12:00:00+00:00",
    time_zone: str = "UTC",
) -> tuple[MockConfigEntry, str]:
    """Set up a deterministic growbox entry for schedule-flexibility integration tests."""
    await hass.config.async_set_time_zone(time_zone)
    freezer.move_to(frozen_iso)
    hass.states.async_set("sensor.tent_temp", "24.0")
    hass.states.async_set("sensor.tent_rh", "58.0")
    hass.states.async_set("light.tent_lamp", "on", {"brightness": 180})

    entry = make_growbox_entry(
        name="Schedule Tent",
        temp_sensors=("sensor.tent_temp",),
        humidity_sensors=("sensor.tent_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_VEG.value,
        phase_day=10,
        grow_light="light.tent_lamp",
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    return entry, status_entity_id(hass, entry.entry_id)


async def test_lights_on_shift_service_widgets_tick_reconfigure_and_logbook_end_to_end(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """End-to-end HA integration test for shift_lights_on_time, widgets, tick sync, and logbook."""
    entry, status_eid = await _setup_schedule_tent(hass, freezer)
    coord = entry.runtime_data.coordinator

    # 1) Calling shift_lights_on_time without target_time or cancel raises validation error.
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_SHIFT_LIGHTS_ON_TIME,
            {"entity_id": status_eid},
            blocking=True,
            return_response=True,
        )

    # 2) Start gradual shift 06:00 -> 08:00 at 30 min/day.
    shift_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        {"entity_id": status_eid, "target_time": "08:00:00", "max_minutes_per_day": 30},
        blocking=True,
        return_response=True,
    )
    assert shift_resp is not None
    shift_payload = shift_resp["shift"]
    assert isinstance(shift_payload, dict)
    assert shift_payload["active"] is True
    assert shift_payload["target_time"] == "08:00"
    assert shift_payload["total_steps"] == 4

    # Both light_cycle and run_overview widgets + status sensor expose the active shift.
    lc = build_light_cycle_response(hass, growbox="Schedule Tent", language="en")
    assert lc["found"] is True
    assert lc["lights_on_shift"] is not None
    assert lc["lights_on_shift"]["target_time"] == "08:00"
    assert lc["effective_hours_on"] == lc["hours_on"]

    ro = build_run_overview_response(hass, growbox="Schedule Tent", language="en")
    assert ro["found"] is True
    assert ro["lights_on_shift"] is not None
    assert ro["phase_plan"] is not None
    assert ro["phase_plan"]["total_planned_days"] == 102
    assert ro["phase_plan"]["active_phase_due"] is False

    status_state = hass.states.get(status_eid)
    assert status_state is not None
    assert status_state.attributes["lights_on_shift"]["target_time"] == "08:00"
    assert status_state.attributes["phase_plan_due"] is False

    # 2b) Earlier shift shortens effective_hours_on to match the earlier lights_off_time.
    earlier_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        {"entity_id": status_eid, "target_time": "04:00:00", "max_minutes_per_day": 30},
        blocking=True,
        return_response=True,
    )
    assert earlier_resp is not None
    earlier_shift = earlier_resp["shift"]
    assert isinstance(earlier_shift, dict)
    assert earlier_shift["direction"] == "earlier"
    lc_earlier = build_light_cycle_response(hass, growbox="Schedule Tent", language="en")
    assert lc_earlier["found"] is True
    assert lc_earlier["hours_on"] == 18.0
    assert lc_earlier["effective_hours_on"] == 17.5
    assert lc_earlier["lights_on_time"] == "06:00"
    assert lc_earlier["lights_off_time"] == "23:30"

    # 3) Cancel shift keeps current reached time and clears shift.
    cancel_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        {"entity_id": status_eid, "cancel": True},
        blocking=True,
        return_response=True,
    )
    assert cancel_resp is not None
    cancel_shift = cancel_resp["shift"]
    assert isinstance(cancel_shift, dict)
    assert cancel_shift["active"] is False
    assert cancel_shift["cancelled"] is True
    assert coord.stored_state.counters.lights_on_shift is None

    # Same target time as current is a clean no-op.
    noop_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        {"entity_id": status_eid, "target_time": "06:00:00"},
        blocking=True,
        return_response=True,
    )
    assert noop_resp is not None
    noop_shift = noop_resp["shift"]
    assert isinstance(noop_shift, dict)
    assert noop_shift["active"] is False

    # 4) Completing a shift during a coordinator tick syncs entry.data[CONF_LIGHTS_ON_TIME].
    past_due = datetime(2026, 6, 15, 6, 0, tzinfo=UTC)
    coord.stored_state.counters = PersistentCounters(
        run_started_at=coord.stored_state.counters.run_started_at,
        phase_started_at=coord.stored_state.counters.phase_started_at,
        lights_on_shift=LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(6, 0),
            target_time=time(6, 30),
            max_minutes_per_day=30,
            step_direction=1,
            next_step_at_utc=past_due,
            total_steps=1,
            completed_steps=0,
        ),
    )
    await coord.async_refresh()
    assert entry.data[CONF_LIGHTS_ON_TIME] == "06:30:00"
    assert coord.stored_state.counters.lights_on_shift is None

    # 5) Reconfigure changing lights_on_time cancels any pending shift; finish/start preserves it.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        {"entity_id": status_eid, "target_time": "08:00:00", "max_minutes_per_day": 30},
        blocking=True,
    )
    assert coord.stored_state.counters.lights_on_shift is not None
    state_copy = StoredGrowboxState.from_dict(coord.stored_state.to_dict())
    now_t = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    apply_finish_run(hass, entry, state_copy, now=now_t, next_phase=GrowthPhase.DRYING)
    assert state_copy.counters.lights_on_shift is not None
    apply_start_new_run(hass, entry, state_copy, now=now_t, initial_phase=GrowthPhase.SEEDLING)
    assert state_copy.counters.lights_on_shift is not None

    await coord.async_sync_reconfigured_state(
        new_mode=OperatingMode.AUTOPILOT,
        new_phase=coord.stored_state.active_phase,
        phase_day=1,
        baseline=None,
        cancel_lights_on_shift=True,
    )
    assert coord.stored_state.counters.lights_on_shift is None

    # 6) Logbook message formatting in EN and DE for all three shift activity kinds.
    for lang, expected_rate in (("en", "30 min/d"), ("de", "30\xa0Min./T.")):
        started_msg = format_activity_message(
            {
                "kind": "lights_on_shift_started",
                "from_state": "06:00",
                "to_state": "08:00",
                "detail": "30 min/d",
            },
            language=lang,
        )
        assert "06:00" in started_msg and "08:00" in started_msg and expected_rate in started_msg
        assert "08:00" in format_activity_message(
            {"kind": "lights_on_shift_completed", "to_state": "08:00"},
            language=lang,
        )
        cancelled_msg = format_activity_message(
            {
                "kind": "lights_on_shift_cancelled",
                "from_state": "08:00",
                "to_state": "06:30",
            },
            language=lang,
        )
        assert "06:30" in cancelled_msg and "08:00" in cancelled_msg


async def test_phase_plan_service_binary_sensor_widgets_and_run_lifecycle_end_to_end(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """End-to-end HA integration test for set_phase_plan, phase_plan_due, and run lifecycle."""
    entry, status_eid = await _setup_schedule_tent(hass, freezer)

    # 1) Set custom phase plan making day 10 > planned 7 days -> phase_plan_due turns ON.
    ent_reg = er.async_get(hass)
    due_eid = next(
        e.entity_id
        for e in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
        if e.unique_id.endswith("_phase_plan_due")
    )
    due_reg_entry = ent_reg.async_get(due_eid)
    assert due_reg_entry is not None
    assert due_reg_entry.disabled_by is None

    plan_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_PLAN,
        {"entity_id": status_eid, "early_veg": 7, "drying": 12},
        blocking=True,
        return_response=True,
    )
    assert plan_resp is not None
    plan_payload = plan_resp["plan"]
    assert isinstance(plan_payload, dict)
    phase_plan = plan_payload["phase_plan"]
    assert isinstance(phase_plan, dict)
    assert phase_plan["early_veg"] == 7
    assert phase_plan["drying"] == 12

    due_state = hass.states.get(due_eid)
    assert due_state is not None
    assert due_state.state == "on"
    assert due_state.attributes["planned_days"] == 7
    assert due_state.attributes["overdue_days"] == 3

    ro_due = build_run_overview_response(hass, growbox="Schedule Tent", language="en")
    assert ro_due["phase_plan"] is not None
    assert ro_due["phase_plan"]["active_phase_due"] is True
    assert ro_due["phase_plan"]["is_custom"] is True

    # 2) Start new run with keep_phase_plan=True keeps custom plan; default resets it.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {"entity_id": status_eid, "initial_phase": "early_veg", "keep_phase_plan": True},
        blocking=True,
    )
    assert entry.runtime_data.coordinator.stored_state.current_run_phase_plan == {
        "early_veg": 7,
        "drying": 12,
    }
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {"entity_id": status_eid, "initial_phase": "seedling"},
        blocking=True,
    )
    assert entry.runtime_data.coordinator.stored_state.current_run_phase_plan == {}

    # 3) Reset to defaults via set_phase_plan.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_PLAN,
        {"entity_id": status_eid, "early_veg": 20},
        blocking=True,
    )
    assert entry.runtime_data.coordinator.stored_state.current_run_phase_plan == {"early_veg": 20}
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_PLAN,
        {"entity_id": status_eid, "reset_to_defaults": True},
        blocking=True,
    )
    assert entry.runtime_data.coordinator.stored_state.current_run_phase_plan == {}


def test_gradual_shift_dst_spring_forward_and_earlier_shift_outage_preserve_darkness() -> None:
    """DST spring-forward must not double-step, and missed earlier shifts never shrink darkness."""
    tz = ZoneInfo("Europe/Berlin")

    # 1) PEP-495 DST spring-forward (Europe/Berlin 2026-03-29): stepping 03:00 -> 04:00 at 00:30 CET
    #    must schedule the next step on 2026-03-30 04:00 CEST (26.5h later), NOT 2.5h later!
    spring_local = datetime(2026, 3, 29, 0, 30, tzinfo=tz)
    spring_utc = spring_local.astimezone(UTC)
    dst_shift = LightsOnShiftState(
        start_time=time(3, 0),
        current_time=time(3, 0),
        target_time=time(6, 0),
        max_minutes_per_day=60,
        step_direction=1,
        next_step_at_utc=spring_utc - timedelta(minutes=5),
        total_steps=3,
        completed_steps=0,
    )
    adv_dst, comp_dst = advance_lights_on_shift(
        dst_shift,
        now_utc=spring_utc,
        local_dt=spring_local,
        hours_on=12.0,
    )
    assert comp_dst is None
    assert adv_dst is not None
    assert adv_dst.current_time == time(4, 0)
    assert adv_dst.next_step_at_utc == datetime(2026, 3, 30, 4, 0, tzinfo=tz).astimezone(UTC)

    # 2) Earlier-shift (06:00 -> 04:00, 30 min/day) missed at Day 1 17:30 due to HA outage:
    #    waking up at Day 2 05:35 (dark), Day 1 22:00 (dark), or Day 1 17:45 (past cutoff)
    #    must defer to the next shortened lights-off and keep lights OFF during darkness.
    day1_morning = datetime(2026, 6, 1, 10, 0, tzinfo=tz)
    earlier_shift = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(4, 0),
        max_minutes_per_day=30,
        hours_on=12.0,
        now_utc=day1_morning.astimezone(UTC),
        local_dt=day1_morning,
    )
    assert earlier_shift is not None
    assert earlier_shift.next_step_at_utc == datetime(2026, 6, 1, 17, 30, tzinfo=tz).astimezone(UTC)

    for wake_local in (
        datetime(2026, 6, 1, 17, 45, tzinfo=tz),
        datetime(2026, 6, 1, 22, 0, tzinfo=tz),
        datetime(2026, 6, 2, 5, 35, tzinfo=tz),
    ):
        wake_utc = wake_local.astimezone(UTC)
        deferred, comp = advance_lights_on_shift(
            earlier_shift,
            now_utc=wake_utc,
            local_dt=wake_local,
            hours_on=12.0,
        )
        assert comp is None
        assert deferred is not None
        assert deferred.current_time == time(6, 0)
        assert deferred.next_step_at_utc == datetime(2026, 6, 2, 17, 30, tzinfo=tz).astimezone(UTC)

    # End-to-end tick at Day 2 05:35 confirms the flowering grow light stays OFF.
    wake_dark_local = datetime(2026, 6, 2, 5, 35, tzinfo=tz)
    res_wake = evaluate_tick(
        make_tick(
            wake_dark_local.astimezone(UTC),
            local_time=wake_dark_local.time(),
            targets=resolve_effective_targets(
                GrowthPhase.EARLY_FLOWER, genetics=GeneticsType.PHOTOPERIOD
            ),
            temp_c=20.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, False, 0.0),),
            counters=PersistentCounters(lights_on_shift=earlier_shift),
            config=ControllerConfig(lights_on_time=time(6, 0)),
            local_dt=wake_dark_local,
        )
    )
    assert res_wake.is_lights_on is False
    light_cmd = next(c for c in res_wake.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_cmd.turn_on is False
    assert res_wake.counters.lights_on_shift is not None
    assert res_wake.counters.lights_on_shift.current_time == time(6, 0)

    # 3) Short hours_on <= 1.0h earlier shift still shortens the light phase cleanly
    #    instead of clamping short_on_m to 60 min (which would shrink the 23h dark period).
    short_start = datetime(2026, 6, 1, 6, 1, tzinfo=tz)
    short_shift = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(5, 0),
        max_minutes_per_day=60,
        hours_on=1.0,
        now_utc=short_start.astimezone(UTC),
        local_dt=short_start,
        pre_dark_purge_minutes=5.0,
    )
    assert short_shift is not None
    assert short_shift.total_steps == 2
    assert short_shift.next_step_at_utc == datetime(2026, 6, 1, 6, 30, tzinfo=tz).astimezone(UTC)


async def test_widgets_and_coordinator_honor_active_lights_on_shift(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Overview, climate, irrigation, run-overview, and settings widgets must honor active shift."""
    await hass.config.async_set_time_zone("UTC")
    # 07:00 UTC is DAY under unshifted 06:00, but DARK under shifted current_time=08:00.
    freezer.move_to("2026-06-15T07:00:00+00:00")
    hass.states.async_set("sensor.shift_t", "20.0")
    hass.states.async_set("sensor.shift_h", "50.0")
    hass.states.async_set("light.shift_lamp", "off")
    hass.states.async_set("switch.shift_pump", "off")

    entry = make_growbox_entry(
        name="Shifted Tent",
        temp_sensors=("sensor.shift_t",),
        humidity_sensors=("sensor.shift_h",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        phase_day=20,
        grow_light="light.shift_lamp",
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode=OperatingMode.AUTOPILOT.value,
        subentries_data=[
            {
                "data": {
                    CONF_ZONE_NAME: "Bed 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.shift_pump",
                    CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
                    CONF_IRRIGATION_MODE: IrrigationMode.INTERVAL.value,
                    CONF_INTERVAL_HOURS: 1.0,
                },
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "irr_shift_1",
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    active_shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(8, 0),
        target_time=time(10, 0),
        max_minutes_per_day=60,
        step_direction=1,
        next_step_at_utc=datetime(2026, 6, 16, 8, 0, tzinfo=UTC),
        total_steps=4,
        completed_steps=2,
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        lights_on_shift=active_shift,
    )
    z_sub = coord.irrigation_zone_subentries[0]
    # Candidate is 07:10 + 1h = 08:10 (inside shifted 08:00..08:30 post-lights-on delay,
    # whereas unshifted 06:00 would wrongly allow 08:10 without delaying to 08:30).
    coord.stored_state.irrigation_zones[z_sub.subentry_id] = IrrigationZonePersistentState(
        last_completed_watering_at=datetime(2026, 6, 15, 7, 10, tzinfo=UTC),
    )
    await coord.async_refresh()

    # 1) Shared coordinator helper reflects active shift (DARK at 07:00, effective_on=08:00).
    resolved = coord.resolve_effective_photoperiod()
    assert resolved.window.is_lights_on is False
    assert resolved.effective_lights_on_time == time(8, 0)
    assert resolved.active_shift == active_shift

    # 2) Overview widget: dark period, scheduled_is_on=False, night temp band active.
    overview = build_growbox_overview_response(hass, growbox="Shifted Tent", language="en")
    assert overview["found"] is True
    assert overview["is_dark_period"] is True
    assert overview["light"] is not None
    assert overview["light"]["scheduled_is_on"] is False
    targets = coord.effective_targets()
    assert overview["metrics"]["temp"]["target_band"] == (
        round(targets.night_temp_c.low, 1),
        round(targets.night_temp_c.high, 1),
    )

    # 3) Climate targets widget: is_lights_on=False, lights_on_minutes=480 (08:00),
    #    and dark_intervals ends at 07:00 (current dark span) instead of 06:00.
    climate_resp = build_climate_targets_response(hass, growbox="Shifted Tent", language="en")
    assert climate_resp["found"] is True
    assert climate_resp["photoperiod"]["is_lights_on"] is False
    assert climate_resp["photoperiod"]["lights_on_minutes"] == 480.0
    assert climate_resp["dark_intervals"][-1][1] == "2026-06-15T07:00:00+00:00"

    # 4) Irrigation widget: next_interval_at_iso shifts 08:10 -> 08:30 relative to 08:00.
    irr_resp = build_irrigation_overview_response(hass, growbox="Shifted Tent", language="en")
    assert irr_resp["found"] is True
    assert irr_resp["zones"][0]["next_interval_at_iso"] == "2026-06-15T08:30:00+00:00"

    # 5) Just-completed shift (clock passed final step before next tick): run_overview &
    #    settings_hub both reflect completion immediately instead of stale active shift.
    final_shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(9, 0),
        target_time=time(10, 0),
        max_minutes_per_day=60,
        step_direction=1,
        next_step_at_utc=datetime(2026, 6, 15, 9, 0, tzinfo=UTC),
        total_steps=4,
        completed_steps=3,
    )
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=replace(coord.data.result.counters, lights_on_shift=final_shift),
        ),
    )
    freezer.move_to("2026-06-15T09:05:00+00:00")
    run_ov = build_run_overview_response(hass, growbox="Shifted Tent", language="en")
    assert run_ov["found"] is True
    assert run_ov["lights_on_shift"] is None
    settings_cat = build_settings_catalog_response(hass, growbox="Shifted Tent", language="en")
    assert settings_cat["found"] is True
    light_group = next(
        g for g in settings_cat["growboxes"][0]["groups"] if g["key"] == "light_photoperiod"
    )
    lights_on_row = next(r for r in light_group["rows"] if r["key"] == "lights_on_time")
    assert lights_on_row.get("hint") is None

    # 6) Completion tick where snapshot.config still has 06:00 while result.completed_lights_on_time
    #    carries 10:00 resolves 10:00 (not stale 06:00).
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=replace(coord.data.result.counters, lights_on_shift=None),
            completed_lights_on_time=time(10, 0),
        ),
    )
    resolved_done = coord.resolve_effective_photoperiod()
    assert resolved_done.effective_lights_on_time == time(10, 0)
    assert resolved_done.window.is_lights_on is False

    # 7) Active earlier-shift day: light_cycle widget exposes shortened effective_hours_on (11.5h)
    #    matching lights_off_time (19:30) while keeping phase target ratio hours_on=12.0.
    earlier_shift = LightsOnShiftState(
        start_time=time(8, 0),
        current_time=time(8, 0),
        target_time=time(6, 0),
        max_minutes_per_day=30,
        step_direction=-1,
        next_step_at_utc=datetime(2026, 6, 15, 19, 30, tzinfo=UTC),
        total_steps=4,
        completed_steps=0,
    )
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=replace(coord.data.result.counters, lights_on_shift=earlier_shift),
            completed_lights_on_time=None,
        ),
    )
    freezer.move_to("2026-06-15T12:00:00+00:00")
    lc_short = build_light_cycle_response(hass, growbox="Shifted Tent", language="en")
    assert lc_short["found"] is True
    assert lc_short["hours_on"] == 12.0
    assert lc_short["effective_hours_on"] == 11.5
    assert lc_short["lights_on_time"] == "08:00"
    assert lc_short["lights_off_time"] == "19:30"


def test_gradual_shift_dst_projection_short_hours_naive_inputs_and_zero_rem() -> None:
    """Verify DST-safe later-shift projection, short hours_on, naive timestamps, and rem==0."""
    berlin = ZoneInfo("Europe/Berlin")

    # 1) Spring-forward later shift (01:30 -> 03:30 by 120m on 2026-03-29):
    #    01:30 CET (00:30 UTC) + 120 wall min across the 02:00->03:00 gap lands at 03:30 CEST
    #    (01:30 UTC, 60 real min later), not 04:30 CEST.
    spring_shift = LightsOnShiftState(
        start_time=time(1, 30),
        current_time=time(1, 30),
        target_time=time(3, 30),
        max_minutes_per_day=120,
        step_direction=1,
        next_step_at_utc=datetime(2026, 3, 29, 0, 30, tzinfo=UTC),
        total_steps=1,
        completed_steps=0,
    )
    spring_dark = datetime(2026, 3, 29, 1, 0, tzinfo=berlin)
    win_sp, nxt_sp, _, _ = evaluate_effective_photoperiod(
        local_time=spring_dark.time(),
        base_lights_on_time=time(1, 30),
        shift=spring_shift,
        hours_on=12.0,
        local_dt=spring_dark,
        now_utc=spring_dark.astimezone(UTC),
    )
    assert win_sp.is_lights_on is False
    assert nxt_sp == datetime(2026, 3, 29, 1, 30, tzinfo=UTC)
    assert win_sp.minutes_until_transition == pytest.approx(90.0)

    # 2) Fall-back later shift from ambiguous fold (02:30 -> 04:30 by 60m on 2026-10-25):
    #    02:30 CEST (00:30 UTC) steps to 03:30 CET (02:30 UTC, 120 real min later).
    fall_shift = LightsOnShiftState(
        start_time=time(2, 30),
        current_time=time(2, 30),
        target_time=time(4, 30),
        max_minutes_per_day=60,
        step_direction=1,
        next_step_at_utc=datetime(2026, 10, 25, 0, 30, tzinfo=UTC),
        total_steps=2,
        completed_steps=0,
    )
    fall_dark = datetime(2026, 10, 25, 1, 30, tzinfo=berlin)
    win_fb, nxt_fb, _, _ = evaluate_effective_photoperiod(
        local_time=fall_dark.time(),
        base_lights_on_time=time(2, 30),
        shift=fall_shift,
        hours_on=12.0,
        local_dt=fall_dark,
        now_utc=fall_dark.astimezone(UTC),
    )
    assert win_fb.is_lights_on is False
    assert nxt_fb == datetime(2026, 10, 25, 2, 30, tzinfo=UTC)
    assert win_fb.minutes_until_transition == pytest.approx(180.0)

    # 3) Spring-forward gap inversion (02:30 -> 03:00 by 30m on 2026-03-29):
    #    02:30 springs to 03:30 CEST (01:30 UTC), past 03:00 CEST (01:00 UTC), so lights turn on
    #    at 01:30 UTC instead of projecting 23.5h into tomorrow.
    inv_shift = LightsOnShiftState(
        start_time=time(2, 30),
        current_time=time(2, 30),
        target_time=time(3, 0),
        max_minutes_per_day=30,
        step_direction=1,
        next_step_at_utc=datetime(2026, 3, 29, 1, 30, tzinfo=UTC),
        total_steps=1,
        completed_steps=0,
    )
    inv_dark = datetime(2026, 3, 29, 3, 0, tzinfo=berlin)
    _, nxt_inv, _, _ = evaluate_effective_photoperiod(
        local_time=inv_dark.time(),
        base_lights_on_time=time(2, 30),
        shift=inv_shift,
        hours_on=12.0,
        local_dt=inv_dark,
        now_utc=inv_dark.astimezone(UTC),
    )
    assert nxt_inv == datetime(2026, 3, 29, 1, 30, tzinfo=UTC)

    # 4) Later shift without local_dt uses exact +extra_m fallback; rem==0 adds no phantom +1m.
    fb_shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(6, 0),
        target_time=time(7, 0),
        max_minutes_per_day=30,
        step_direction=1,
        next_step_at_utc=datetime(2026, 6, 2, 6, 0, tzinfo=UTC),
    )
    _, nxt_plain, _, _ = evaluate_effective_photoperiod(
        local_time=time(5, 0),
        base_lights_on_time=time(6, 0),
        shift=fb_shift,
        hours_on=12.0,
        local_dt=None,
        now_utc=datetime(2026, 6, 2, 5, 0, tzinfo=UTC),
    )
    assert nxt_plain == datetime(2026, 6, 2, 6, 30, tzinfo=UTC)

    done_shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(7, 0),
        target_time=time(7, 0),
        max_minutes_per_day=30,
        step_direction=1,
        next_step_at_utc=datetime(2026, 6, 2, 7, 0, tzinfo=UTC),
    )
    win_done, nxt_done, _, _ = evaluate_effective_photoperiod(
        local_time=time(6, 0),
        base_lights_on_time=time(7, 0),
        shift=done_shift,
        hours_on=12.0,
        local_dt=None,
        now_utc=datetime(2026, 6, 2, 6, 0, tzinfo=UTC),
    )
    assert nxt_done == datetime(2026, 6, 2, 7, 0, tzinfo=UTC)
    assert win_done.minutes_until_transition == pytest.approx(60.0)

    # 5) Short hours_on=0.5 earlier shift shortens effective_hours_on to 0.25h (15 min) rather
    #    than clamping at 0.5h; non-finite pre_dark_purge_minutes and naive timestamps never raise.
    short_now = datetime(2026, 6, 1, 6, 1)
    short_shift = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(5, 30),
        max_minutes_per_day=30,
        hours_on=0.5,
        now_utc=short_now,
        pre_dark_purge_minutes=math.inf,
    )
    assert short_shift is not None
    assert short_shift.next_step_at_utc == datetime(2026, 6, 1, 6, 15, tzinfo=UTC)
    win_short, _, _, eff_h = evaluate_effective_photoperiod(
        local_time=time(6, 10),
        base_lights_on_time=time(6, 0),
        shift=short_shift,
        hours_on=0.5,
        pre_dark_purge_minutes=6.0,
        now_utc=datetime(2026, 6, 1, 6, 10),
    )
    assert eff_h == pytest.approx(0.25)
    assert win_short.in_pre_dark_purge is True
    # Naive now_utc + naive next_step_at_utc advance cleanly without TypeError.
    naive_shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(6, 0),
        target_time=time(6, 30),
        max_minutes_per_day=30,
        step_direction=1,
        next_step_at_utc=datetime(2026, 6, 2, 6, 0),
    )
    adv_none, comp_time = advance_lights_on_shift(
        naive_shift,
        now_utc=datetime(2026, 6, 2, 6, 0),
        hours_on=12.0,
    )
    assert adv_none is None
    assert comp_time == time(6, 30)


def test_gradual_shift_partial_final_step_grace_boundary_and_flowering_dark_guard() -> None:
    """Partial final steps, earlier-shift grace boundary, and dark-period guard during shift."""
    tz = ZoneInfo("Europe/Berlin")

    # 1) Non-divisible later shift (06:00 -> 07:15 at 30m/day): final partial step projects +15m
    #    (not +30m) and completes cleanly at 07:15 without overshooting.
    later_partial = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(7, 15),
        max_minutes_per_day=30,
        hours_on=12.0,
        now_utc=datetime(2026, 6, 1, 10, 0, tzinfo=tz).astimezone(UTC),
        local_dt=datetime(2026, 6, 1, 10, 0, tzinfo=tz),
    )
    assert later_partial is not None
    assert later_partial.total_steps == 3
    s1, c1 = advance_lights_on_shift(
        later_partial,
        now_utc=datetime(2026, 6, 2, 6, 0, tzinfo=tz).astimezone(UTC),
        local_dt=datetime(2026, 6, 2, 6, 0, tzinfo=tz),
        hours_on=12.0,
    )
    assert c1 is None and s1 is not None and s1.current_time == time(6, 30)
    s2, c2 = advance_lights_on_shift(
        s1,
        now_utc=datetime(2026, 6, 3, 6, 30, tzinfo=tz).astimezone(UTC),
        local_dt=datetime(2026, 6, 3, 6, 30, tzinfo=tz),
        hours_on=12.0,
    )
    assert c2 is None and s2 is not None and s2.current_time == time(7, 0)
    dark_before_final = datetime(2026, 6, 4, 6, 30, tzinfo=tz)
    win_fin, nxt_fin, eff_on_fin, _ = evaluate_effective_photoperiod(
        local_time=dark_before_final.time(),
        base_lights_on_time=time(6, 0),
        shift=s2,
        hours_on=12.0,
        local_dt=dark_before_final,
        now_utc=dark_before_final.astimezone(UTC),
    )
    assert win_fin.is_lights_on is False
    assert eff_on_fin == time(7, 0)
    assert nxt_fin == datetime(2026, 6, 4, 7, 15, tzinfo=tz).astimezone(UTC)
    assert win_fin.minutes_until_transition == pytest.approx(45.0)
    s3, c3 = advance_lights_on_shift(
        s2,
        now_utc=datetime(2026, 6, 4, 7, 0, tzinfo=tz).astimezone(UTC),
        local_dt=datetime(2026, 6, 4, 7, 0, tzinfo=tz),
        hours_on=12.0,
    )
    assert s3 is None and c3 == time(7, 15)

    # 2) Non-divisible earlier shift (06:00 -> 04:45 at 30m/day): final step shortens light by
    #    15 min (11.75h) and completes cleanly at 04:45.
    earlier_final = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(5, 0),
        target_time=time(4, 45),
        max_minutes_per_day=30,
        step_direction=-1,
        next_step_at_utc=datetime(2026, 6, 3, 16, 45, tzinfo=tz).astimezone(UTC),
        total_steps=3,
        completed_steps=2,
    )
    midday_local = datetime(2026, 6, 3, 12, 0, tzinfo=tz)
    _, nxt_e_fin, _, eff_h_fin = evaluate_effective_photoperiod(
        local_time=midday_local.time(),
        base_lights_on_time=time(6, 0),
        shift=earlier_final,
        hours_on=12.0,
        local_dt=midday_local,
        now_utc=midday_local.astimezone(UTC),
    )
    assert eff_h_fin == pytest.approx(11.75)
    assert nxt_e_fin == datetime(2026, 6, 3, 16, 45, tzinfo=tz).astimezone(UTC)
    ef_done, ef_time = advance_lights_on_shift(
        earlier_final,
        now_utc=datetime(2026, 6, 3, 16, 45, tzinfo=tz).astimezone(UTC),
        local_dt=datetime(2026, 6, 3, 16, 45, tzinfo=tz),
        hours_on=12.0,
    )
    assert ef_done is None and ef_time == time(4, 45)

    # 3) Earlier-shift 2-minute fire grace window: +90s advances, +121s defers to next day.
    day1_morning = datetime(2026, 6, 1, 10, 0, tzinfo=tz)
    grace_shift = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(4, 0),
        max_minutes_per_day=30,
        hours_on=12.0,
        now_utc=day1_morning.astimezone(UTC),
        local_dt=day1_morning,
    )
    assert grace_shift is not None
    assert grace_shift.next_step_at_utc == datetime(2026, 6, 1, 17, 30, tzinfo=tz).astimezone(UTC)

    in_grace_local = datetime(2026, 6, 1, 17, 31, 30, tzinfo=tz)
    adv_ok, comp_ok = advance_lights_on_shift(
        grace_shift,
        now_utc=in_grace_local.astimezone(UTC),
        local_dt=in_grace_local,
        hours_on=12.0,
    )
    assert comp_ok is None and adv_ok is not None
    assert adv_ok.current_time == time(5, 30)
    assert adv_ok.completed_steps == 1

    past_grace_local = datetime(2026, 6, 1, 17, 32, 1, tzinfo=tz)
    adv_def, comp_def = advance_lights_on_shift(
        grace_shift,
        now_utc=past_grace_local.astimezone(UTC),
        local_dt=past_grace_local,
        hours_on=12.0,
    )
    assert comp_def is None and adv_def is not None
    assert adv_def.current_time == time(6, 0)
    assert adv_def.completed_steps == 0
    assert adv_def.next_step_at_utc == datetime(2026, 6, 2, 17, 30, tzinfo=tz).astimezone(UTC)

    # 4) Flowering dark-period light-leak guard holds during the shifted dark extension (06:15
    #    after 06:00 -> 06:30): inspection light stays blocked and door-open raises dark-leak alert.
    extended_dark_local = datetime(2026, 6, 2, 6, 15, tzinfo=tz)
    extended_dark_utc = extended_dark_local.astimezone(UTC)
    flower_targets = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER, genetics=GeneticsType.PHOTOPERIOD
    )
    guarded_tick = evaluate_tick(
        make_tick(
            extended_dark_utc,
            local_time=extended_dark_local.time(),
            targets=flower_targets,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                20.0,
                50.0,
                contact_open=True,
                contact_open_since_utc=extended_dark_utc - timedelta(seconds=1),
            ),
            actuators=(ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, False, 0.0),),
            counters=PersistentCounters(lights_on_shift=s1),
            config=ControllerConfig(lights_on_time=time(6, 0)),
            inspection_light_until=extended_dark_utc + timedelta(minutes=10),
            local_dt=extended_dark_local,
        )
    )
    assert guarded_tick.is_lights_on is False
    light_cmd = next(c for c in guarded_tick.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_cmd.turn_on is False
    assert any(ev.code == "flowering_dark_period_door_open" for ev in guarded_tick.safety_events)


def test_gradual_shift_dst_fall_back_advance_and_flowering_dark_preservation() -> None:
    """DST fall-back keeps CET wall-clock cadence and never shortens flowering darkness."""
    berlin = ZoneInfo("Europe/Berlin")

    # 1) Later shift stepping on fall-back day (2026-10-25 02:00 CEST -> 03:00): next step lands
    #    on 2026-10-26 03:00 CET (26 real hours later), with zero PEP-495 drift.
    fb_local = datetime(2026, 10, 25, 2, 0, fold=0, tzinfo=berlin)
    fb_utc = fb_local.astimezone(UTC)
    fb_shift = LightsOnShiftState(
        start_time=time(2, 0),
        current_time=time(2, 0),
        target_time=time(4, 0),
        max_minutes_per_day=60,
        step_direction=1,
        next_step_at_utc=fb_utc,
        total_steps=2,
        completed_steps=0,
    )
    adv_fb, comp_fb = advance_lights_on_shift(
        fb_shift,
        now_utc=fb_utc,
        local_dt=fb_local,
        hours_on=12.0,
    )
    assert comp_fb is None and adv_fb is not None
    assert adv_fb.current_time == time(3, 0)
    assert adv_fb.next_step_at_utc == datetime(2026, 10, 26, 3, 0, tzinfo=berlin).astimezone(UTC)

    # 2) Multi-day flowering earlier shift across the fall-back weekend (2026-10-24..2026-10-28):
    #    completes cleanly at 05:00 with every dark period >= 12.0h (13.0h on the fall-back night).
    start_fb = datetime(2026, 10, 24, 10, 0, tzinfo=berlin)
    earlier_fb = create_lights_on_shift(
        current_time=time(6, 0),
        target_time=time(5, 0),
        max_minutes_per_day=30,
        hours_on=12.0,
        now_utc=start_fb.astimezone(UTC),
        local_dt=start_fb,
    )
    assert earlier_fb is not None
    sim_fb = _simulate_shift_schedule(
        start_local=start_fb,
        initial_lights_on=time(6, 0),
        shift=earlier_fb,
        days=4,
    )
    assert sim_fb.completed_at == time(5, 0)
    assert sim_fb.final_shift is None
    assert sim_fb.dark_durations_h == (13.0, 12.0, 12.0, 12.0)
    assert sim_fb.light_durations_h == (11.5, 12.0, 12.0)


async def test_lights_shift_step_clamping_and_save_error_rollback(
    hass: HomeAssistant,
) -> None:
    """Clamp float/invalid step minutes safely and roll back counters on save failure."""
    from custom_components.kraut_control.coordinator.lights_shift import (
        _clamp_shift_step_minutes,
    )

    assert _clamp_shift_step_minutes(45) == 45
    assert _clamp_shift_step_minutes(22.9) == 22
    assert _clamp_shift_step_minutes(True) == 30
    assert _clamp_shift_step_minutes(math.nan) == 30

    entry = make_growbox_entry(name="Shift Rollback Tent")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert coord.stored_state.counters.lights_on_shift is None
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("disk full")),
        pytest.raises(OSError, match="disk full"),
    ):
        await coord.async_shift_lights_on_time(target_time=time(8, 0), max_minutes_per_day=30)
    assert coord.stored_state.counters.lights_on_shift is None
