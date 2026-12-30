"""Unit and integration tests for Weather-Forecast Planning (Heat Waves)."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.weather import WeatherEntityFeature
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator.formatting import (
    format_action_hint,
    format_heat_wave_recommendations,
    format_heat_wave_summary,
    serialize_heat_wave_advisory,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    HeatWaveAdvisory,
    LightsOnShiftState,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    LungRoomStatus,
    OperatingMode,
    OutdoorWeatherForecast,
    PersistentCounters,
    PriorityTier,
    RoleLoadCounters,
    SharedLungRoomTargets,
    TickResult,
    TickSnapshot,
    WeatherForecastDay,
    ZoneEnvironment,
    ZoneKind,
    apply_action_hint_snooze,
    evaluate_heat_wave_advisory,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.action_hints import (
    count_climate_action_hints,
)
from custom_components.kraut_control.engine.models import (
    ActionHint,
    UnmetDemandCounters,
)
from custom_components.kraut_control.frontend.widgets.overview import (
    build_growbox_overview_response,
)
from custom_components.kraut_control.frontend.widgets.status_telemetry import (
    build_status_telemetry_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.runs.calendar_plan import build_run_plan_events
from custom_components.kraut_control.runs.digest import async_build_daily_digest
from custom_components.kraut_control.weather_forecast import (
    WeatherForecastCache,
    _extract_entity_forecast_list,
    _parse_forecast_date,
    _parse_forecast_entries,
)

from ._helpers import make_growbox_entry

_BASE_UTC = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
_TODAY = date(2026, 7, 10)


def _make_snapshot(
    *,
    phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    forecast_days: tuple[WeatherForecastDay, ...] = (),
    forecast_entity_id: str | None = "weather.home",
    include_forecast: bool = True,
    actuators: tuple[ActuatorStateSnapshot, ...] = (),
    lung_room: ZoneEnvironment | None = None,
    lung_room_has_cooler: bool = False,
    lights_on_time: time = time(6, 0),
    counters: PersistentCounters | None = None,
    now_utc: datetime = _BASE_UTC,
    local_dt: datetime | None = _BASE_UTC,
    autoflower_hours_on: float = 18.0,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    maintenance_pause_until: datetime | None = None,
) -> TickSnapshot:
    targets = resolve_effective_targets(
        phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
    )
    forecast = (
        OutdoorWeatherForecast(days=forecast_days, entity_id=forecast_entity_id)
        if include_forecast
        else None
    )
    return TickSnapshot(
        now_utc=now_utc,
        local_time=(local_dt or now_utc).time(),
        operating_mode=operating_mode,
        targets=targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, temperature_c=24.5, relative_humidity_pct=52.0),
        lung_room=lung_room,
        actuators=actuators,
        counters=counters or PersistentCounters(),
        config=ControllerConfig(lights_on_time=lights_on_time),
        maintenance_pause_until=maintenance_pause_until,
        local_dt=local_dt,
        outdoor_forecast=forecast,
        lung_room_has_cooler=lung_room_has_cooler,
    )


def _make_result(
    *,
    counters: PersistentCounters | None = None,
    capacity_states: tuple[tuple[str, Any], ...] = (),
    completed_lights_on_time: time | None = None,
) -> TickResult:
    return TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=(),
        next_wakeup_utc=_BASE_UTC + timedelta(seconds=30),
        counters=counters or PersistentCounters(),
        capacity_states=capacity_states,
        completed_lights_on_time=completed_lights_on_time,
    )


# ---------------------------------------------------------------------------
# Pure engine tests
# ---------------------------------------------------------------------------


def test_engine_returns_none_on_standby_missing_or_empty_forecast() -> None:
    hot_days = (
        WeatherForecastDay(_TODAY, 35.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 36.0),
    )
    res = _make_result()

    assert (
        evaluate_heat_wave_advisory(
            _make_snapshot(operating_mode=OperatingMode.STANDBY, forecast_days=hot_days),
            res,
        )
        is None
    )
    assert evaluate_heat_wave_advisory(_make_snapshot(include_forecast=False), res) is None
    assert evaluate_heat_wave_advisory(_make_snapshot(forecast_days=()), res) is None


def test_engine_filters_window_plausibility_and_deduplicates_dates() -> None:
    # Out-of-window (yesterday, +6 days), NaN, inf, and out-of-range temps are ignored.
    days = (
        WeatherForecastDay(_TODAY - timedelta(days=1), 42.0),
        WeatherForecastDay(_TODAY + timedelta(days=6), 42.0),
        WeatherForecastDay(_TODAY, math.nan),
        WeatherForecastDay(_TODAY, math.inf),
        WeatherForecastDay(_TODAY, 95.0),
        WeatherForecastDay(_TODAY, -70.0),
    )
    assert evaluate_heat_wave_advisory(_make_snapshot(forecast_days=days), _make_result()) is None

    # Deduplication keeps max high per date; equal peaks tie-break to earliest date.
    dup_days = (
        WeatherForecastDay(_TODAY + timedelta(days=2), 30.0),
        WeatherForecastDay(_TODAY + timedelta(days=2), 33.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 33.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 29.0),
    )
    snap = _make_snapshot(forecast_days=dup_days, local_dt=None)
    advisory = evaluate_heat_wave_advisory(snap, _make_result())
    assert advisory is not None
    assert advisory.start_date == _TODAY + timedelta(days=1)
    assert advisory.end_date == _TODAY + timedelta(days=2)
    assert advisory.peak_date == _TODAY + timedelta(days=1)
    assert advisory.peak_temp_c == 33.0
    assert advisory.hot_days_count == 2
    assert advisory.days_until_start == 1


@pytest.mark.parametrize(
    ("phase", "has_cooler", "expected_threshold"),
    [
        # Early veg day high = 25.5 -> cooling_limited: max(28, 27.5) = 28.0; cooler: max(32, 30.5) = 32.0
        (GrowthPhase.EARLY_VEG, False, 28.0),
        (GrowthPhase.EARLY_VEG, True, 32.0),
        # Early flower day high = 25.0 -> cooling_limited: max(28, 27) = 28.0; cooler: max(32, 30) = 32.0
        (GrowthPhase.EARLY_FLOWER, False, 28.0),
        (GrowthPhase.EARLY_FLOWER, True, 32.0),
        # Late flower day high = 23.0 -> cooling_limited: max(28, 25) = 28.0; cooler: max(32, 28) = 32.0
        (GrowthPhase.LATE_FLOWER, False, 28.0),
        (GrowthPhase.LATE_FLOWER, True, 32.0),
        # Drying lock_light_off night high = 20.0 -> cooling_limited: max(26, 25) = 26.0; cooler: max(30, 29) = 30.0
        (GrowthPhase.DRYING, False, 26.0),
        (GrowthPhase.DRYING, True, 30.0),
        # Curing lock_light_off night high = 21.0 -> cooling_limited: max(28, 25) = 28.0; cooler: max(32, 29) = 32.0
        (GrowthPhase.CURING, False, 28.0),
        (GrowthPhase.CURING, True, 32.0),
    ],
)
def test_engine_phase_and_cooling_thresholds(
    phase: GrowthPhase,
    has_cooler: bool,
    expected_threshold: float,
) -> None:
    actuators = (
        (ActuatorStateSnapshot("climate.tent_ac", ActuatorRole.COOLER, is_on=False),)
        if has_cooler
        else ()
    )
    # Two days right at expected_threshold should trigger; just below should not.
    below_days = (
        WeatherForecastDay(_TODAY, expected_threshold - 0.1),
        WeatherForecastDay(_TODAY + timedelta(days=1), expected_threshold - 0.1),
    )
    assert (
        evaluate_heat_wave_advisory(
            _make_snapshot(phase=phase, actuators=actuators, forecast_days=below_days),
            _make_result(),
        )
        is None
    )

    at_days = (
        WeatherForecastDay(_TODAY, expected_threshold),
        WeatherForecastDay(_TODAY + timedelta(days=1), expected_threshold),
    )
    advisory = evaluate_heat_wave_advisory(
        _make_snapshot(phase=phase, actuators=actuators, forecast_days=at_days),
        _make_result(),
    )
    assert advisory is not None
    assert advisory.threshold_c == expected_threshold
    assert advisory.cooling_limited is (not has_cooler)


def test_engine_cooling_capability_and_strain_signals() -> None:
    # Lung-Room cooler lowers cooling_limited to False when unstrained.
    two_days_31 = (
        WeatherForecastDay(_TODAY, 31.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 31.0),
    )
    snap_lr_cool = _make_snapshot(
        phase=GrowthPhase.EARLY_FLOWER,
        lung_room_has_cooler=True,
        forecast_days=two_days_31,
    )
    assert evaluate_heat_wave_advisory(snap_lr_cool, _make_result()) is None

    # Excluded tent cooler does NOT count as active cooling.
    excl_cooler = ActuatorStateSnapshot(
        "climate.ac",
        ActuatorRole.COOLER,
        is_on=False,
        excluded=True,
        excluded_until=_BASE_UTC + timedelta(hours=2),
    )
    adv_excl = evaluate_heat_wave_advisory(
        _make_snapshot(actuators=(excl_cooler,), forecast_days=two_days_31),
        _make_result(),
    )
    assert adv_excl is not None
    assert adv_excl.cooling_limited is True

    # Strain signal 1: capacity_states at_capacity on lung_room:cooler
    adv_cap = evaluate_heat_wave_advisory(
        snap_lr_cool,
        _make_result(capacity_states=(("lung_room:cooler", "at_capacity"),)),
    )
    assert adv_cap is not None
    assert adv_cap.cooling_limited is True

    # Strain signal 2: grow_light thermal_dimming_hours >= 0.25
    adv_dim = evaluate_heat_wave_advisory(
        snap_lr_cool,
        _make_result(
            counters=PersistentCounters(
                role_load=(("grow_light", RoleLoadCounters(thermal_dimming_hours=0.25)),)
            )
        ),
    )
    assert adv_dim is not None
    assert adv_dim.cooling_limited is True

    # Strain signal 3: role_load saturation >= 1h and >= 25% of demand on exhaust_fan
    adv_sat = evaluate_heat_wave_advisory(
        snap_lr_cool,
        _make_result(
            counters=PersistentCounters(
                role_load=(
                    ("exhaust_fan", RoleLoadCounters(demand_hours=4.0, saturated_hours=1.0)),
                )
            )
        ),
    )
    assert adv_sat is not None
    assert adv_sat.cooling_limited is True

    # Strain signal 4: unmet_cooling_hours >= 1h and >= 15% of observed_hours (>= 4h)
    adv_unmet = evaluate_heat_wave_advisory(
        snap_lr_cool,
        _make_result(
            counters=PersistentCounters(
                unmet_demand=UnmetDemandCounters(observed_hours=8.0, unmet_cooling_hours=1.2)
            )
        ),
    )
    assert adv_unmet is not None
    assert adv_unmet.cooling_limited is True

    # Below unmet threshold does not mark strained.
    assert (
        evaluate_heat_wave_advisory(
            snap_lr_cool,
            _make_result(
                counters=PersistentCounters(
                    unmet_demand=UnmetDemandCounters(observed_hours=8.0, unmet_cooling_hours=0.5)
                )
            ),
        )
        is None
    )


def test_engine_single_day_blip_vs_extreme_spike_and_severity_tiers() -> None:
    # Single-day minor blip (+2.9 C above 28.0 threshold) is suppressed.
    blip = (WeatherForecastDay(_TODAY + timedelta(days=1), 30.9),)
    assert evaluate_heat_wave_advisory(_make_snapshot(forecast_days=blip), _make_result()) is None

    # Single-day extreme spike (+3.0 C above 28.0 threshold) triggers warning.
    spike = (WeatherForecastDay(_TODAY + timedelta(days=3), 31.0),)
    adv_spike = evaluate_heat_wave_advisory(_make_snapshot(forecast_days=spike), _make_result())
    assert adv_spike is not None
    assert adv_spike.severity == "warning"
    assert adv_spike.hot_days_count == 1
    assert adv_spike.excess_c == 3.0

    # Early heads-up (3-5 days out, moderate multi-day) -> info in Early Flower.
    early_days = (
        WeatherForecastDay(_TODAY + timedelta(days=3), 29.0),
        WeatherForecastDay(_TODAY + timedelta(days=4), 29.5),
    )
    adv_info = evaluate_heat_wave_advisory(
        _make_snapshot(phase=GrowthPhase.EARLY_FLOWER, forecast_days=early_days),
        _make_result(),
    )
    assert adv_info is not None
    assert adv_info.severity == "info"
    assert adv_info.days_until_start == 3

    # Same 3-5 day heads-up in Late Flower or Drying escalates to warning.
    for sensitive in (GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING):
        adv_sens = evaluate_heat_wave_advisory(
            _make_snapshot(phase=sensitive, forecast_days=early_days),
            _make_result(),
        )
        assert adv_sens is not None
        assert adv_sens.severity == "warning"

    # Moderate multi-day starting within 2 days with active cooler (not cooling_limited) -> info.
    cooler = ActuatorStateSnapshot("climate.ac", ActuatorRole.COOLER, is_on=False)
    near_cooler_days = (
        WeatherForecastDay(_TODAY + timedelta(days=1), 33.0),
        WeatherForecastDay(_TODAY + timedelta(days=2), 33.5),
    )
    adv_cooler = evaluate_heat_wave_advisory(
        _make_snapshot(
            phase=GrowthPhase.EARLY_FLOWER,
            actuators=(cooler,),
            forecast_days=near_cooler_days,
        ),
        _make_result(),
    )
    assert adv_cooler is not None
    assert adv_cooler.severity == "info"
    assert adv_cooler.cooling_limited is False


@pytest.mark.parametrize(
    ("phase", "genetics", "hours_on", "lights_on", "expected_time"),
    [
        (GrowthPhase.EARLY_FLOWER, GeneticsType.PHOTOPERIOD, 12.0, time(6, 0), time(21, 0)),
        (GrowthPhase.EARLY_VEG, GeneticsType.PHOTOPERIOD, 18.0, time(6, 0), time(18, 0)),
        (GrowthPhase.EARLY_VEG, GeneticsType.AUTOFLOWER, 16.0, time(6, 0), time(19, 0)),
        (GrowthPhase.EARLY_VEG, GeneticsType.AUTOFLOWER, 20.0, time(6, 0), time(17, 0)),
        # Already night-shifted -> skipped
        (GrowthPhase.EARLY_FLOWER, GeneticsType.PHOTOPERIOD, 12.0, time(21, 0), None),
        (GrowthPhase.EARLY_VEG, GeneticsType.PHOTOPERIOD, 18.0, time(18, 0), None),
        (GrowthPhase.EARLY_VEG, GeneticsType.AUTOFLOWER, 20.0, time(17, 0), None),
        # 24/0 or 22/2 (dark < 4h) -> skipped
        (GrowthPhase.EARLY_VEG, GeneticsType.AUTOFLOWER, 22.0, time(6, 0), None),
        (GrowthPhase.EARLY_VEG, GeneticsType.AUTOFLOWER, 24.0, time(6, 0), None),
    ],
)
def test_engine_night_shift_recommendations_and_suggested_times(
    phase: GrowthPhase,
    genetics: GeneticsType,
    hours_on: float,
    lights_on: time,
    expected_time: time | None,
) -> None:
    hot_days = (
        WeatherForecastDay(_TODAY, 34.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 35.0),
    )
    snap = _make_snapshot(
        phase=phase,
        genetics=genetics,
        autoflower_hours_on=hours_on,
        lights_on_time=lights_on,
        forecast_days=hot_days,
    )
    advisory = evaluate_heat_wave_advisory(snap, _make_result())
    assert advisory is not None
    if expected_time is None:
        assert "shift_lights_to_night" not in advisory.recommendations
        assert advisory.suggested_lights_on_time is None
    else:
        assert "shift_lights_to_night" in advisory.recommendations
        assert advisory.suggested_lights_on_time == expected_time


def test_engine_skips_shift_when_active_shift_already_targets_night() -> None:
    hot_days = (
        WeatherForecastDay(_TODAY, 34.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 35.0),
    )
    shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(10, 0),
        target_time=time(21, 0),
    )
    snap = _make_snapshot(
        phase=GrowthPhase.LATE_FLOWER,
        lights_on_time=time(6, 0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0),
        actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, is_on=True),),
        forecast_days=hot_days,
    )
    advisory = evaluate_heat_wave_advisory(
        snap,
        _make_result(counters=PersistentCounters(lights_on_shift=shift)),
    )
    assert advisory is not None
    assert advisory.recommendations == (
        "pre_cool_lung_room",
        "dim_grow_light",
        "plan_phase_or_harvest_timing",
    )
    assert advisory.suggested_lights_on_time is None


def test_engine_curing_without_lung_room_has_empty_recommendations() -> None:
    hot_days = (
        WeatherForecastDay(_TODAY, 32.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 33.0),
    )
    snap = _make_snapshot(phase=GrowthPhase.CURING, forecast_days=hot_days)
    advisory = evaluate_heat_wave_advisory(snap, _make_result())
    assert advisory is not None
    assert advisory.recommendations == ()
    assert advisory.suggested_lights_on_time is None


def test_engine_tick_action_hint_snooze_dismiss_rearm_pause_and_counters() -> None:
    hot_days = (
        WeatherForecastDay(_TODAY, 33.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 34.0),
    )
    # 1. Emits immediately on first tick (dt == 0.0, persistence_seconds == 0.0).
    snap1 = _make_snapshot(forecast_days=hot_days)
    res1 = evaluate_tick(snap1)
    assert res1.heat_wave_advisory is not None
    assert any(
        h.code == "prepare_heat_wave" and h.target_zone is ZoneKind.OUTDOOR
        for h in res1.action_hints
    )
    # Must NOT skew manual climate window/door setup-advisor counters!
    assert count_climate_action_hints(res1.counters.action_hints.counts) == 0
    assert dict(res1.counters.action_hints.counts)["prepare_heat_wave"] == 1

    # 2. Snoozing hides hint until snooze expires.
    snoozed_counters = apply_action_hint_snooze(
        res1.counters,
        code="prepare_heat_wave",
        now_utc=_BASE_UTC,
        snooze_minutes=60,
    )
    t_30m = _BASE_UTC + timedelta(minutes=30)
    res_snoozed = evaluate_tick(
        _make_snapshot(
            forecast_days=hot_days,
            counters=snoozed_counters,
            now_utc=t_30m,
            local_dt=t_30m,
        )
    )
    assert res_snoozed.heat_wave_advisory is not None
    assert not any(h.code == "prepare_heat_wave" for h in res_snoozed.action_hints)

    t_61m = _BASE_UTC + timedelta(minutes=61)
    res_unsnoozed = evaluate_tick(
        _make_snapshot(
            forecast_days=hot_days,
            counters=res_snoozed.counters,
            now_utc=t_61m,
            local_dt=t_61m,
        )
    )
    assert any(h.code == "prepare_heat_wave" for h in res_unsnoozed.action_hints)

    # 3. Dismissing hides hint across pause/resume, then re-arms cleanly once heat wave clears.
    dismissed_counters = apply_action_hint_snooze(
        res_unsnoozed.counters,
        code="prepare_heat_wave",
        now_utc=t_61m,
        dismiss=True,
    )
    t_62m = t_61m + timedelta(minutes=1)
    res_paused = evaluate_tick(
        _make_snapshot(
            forecast_days=hot_days,
            counters=dismissed_counters,
            now_utc=t_62m,
            local_dt=t_62m,
            maintenance_pause_until=t_62m + timedelta(minutes=10),
        )
    )
    assert res_paused.status is ControllerStatus.PAUSED_MAINTENANCE
    assert res_paused.action_hints == ()
    assert "prepare_heat_wave" in res_paused.counters.action_hints.dismissed_codes

    # Heat wave clears -> dismissal re-arms.
    t_75m = t_62m + timedelta(minutes=13)
    res_cool = evaluate_tick(
        _make_snapshot(
            forecast_days=(WeatherForecastDay(_TODAY, 22.0),),
            counters=res_paused.counters,
            now_utc=t_75m,
            local_dt=t_75m,
        )
    )
    assert res_cool.heat_wave_advisory is None
    assert "prepare_heat_wave" not in res_cool.counters.action_hints.dismissed_codes

    # New heat wave arrives -> hint fires again!
    t_76m = t_75m + timedelta(minutes=1)
    res_rearmed = evaluate_tick(
        _make_snapshot(
            forecast_days=hot_days,
            counters=res_cool.counters,
            now_utc=t_76m,
            local_dt=t_76m,
        )
    )
    assert any(h.code == "prepare_heat_wave" for h in res_rearmed.action_hints)


def test_lung_reconcile_updates_heat_wave_advisory_when_room_cooler_at_capacity() -> None:
    # With an unstrained Lung-Room cooler, 30.5 C x 2 days does not trigger (threshold 32.0 C).
    days_305 = (
        WeatherForecastDay(_TODAY, 30.5),
        WeatherForecastDay(_TODAY + timedelta(days=1), 30.5),
    )
    prev_counters = PersistentCounters(
        last_tick_utc=_BASE_UTC - timedelta(seconds=60),
        saturation_active_seconds=(("room_assist:cooler", 1800.0),),
    )
    snap = _make_snapshot(
        phase=GrowthPhase.EARLY_FLOWER,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
        lung_room_has_cooler=True,
        forecast_days=days_305,
        counters=prev_counters,
    )
    # Warm tent so Lung-Room cooling assist registers at_capacity on lung_room:cooler.
    snap = replace(
        snap,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, temperature_c=29.0, relative_humidity_pct=52.0),
    )
    base_res = evaluate_tick(snap)
    assert base_res.heat_wave_advisory is None

    arb = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="growbox",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        status=LungRoomStatus.COOLING,
        commands=(
            ActuatorCommand(
                actuator_id="climate.room_ac",
                role=ActuatorRole.COOLER,
                turn_on=True,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_cool",
            ),
        ),
    )
    reconciled = reconcile_lung_room_assist(
        base_res,
        snapshot=snap,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(cooler_id="climate.room_ac"),
            arbitration=arb,
        ),
    )
    assert dict(reconciled.capacity_states).get("lung_room:cooler") == "at_capacity"
    assert reconciled.heat_wave_advisory is not None
    assert reconciled.heat_wave_advisory.cooling_limited is True
    assert any(h.code == "prepare_heat_wave" for h in reconciled.action_hints)


# ---------------------------------------------------------------------------
# Formatting & serialization tests
# ---------------------------------------------------------------------------


def test_formatting_and_serialization_en_and_de() -> None:
    advisory_multi = HeatWaveAdvisory(
        severity="warning",
        start_date=date(2026, 7, 11),
        end_date=date(2026, 7, 13),
        peak_date=date(2026, 7, 12),
        peak_temp_c=35.2,
        threshold_c=28.0,
        excess_c=7.2,
        hot_days_count=3,
        days_until_start=1,
        cooling_limited=True,
        recommendations=(
            "shift_lights_to_night",
            "pre_cool_lung_room",
            "dim_grow_light",
            "plan_phase_or_harvest_timing",
        ),
        suggested_lights_on_time=time(21, 0),
        source_entity_id="weather.home",
    )
    serialized = serialize_heat_wave_advisory(advisory_multi)
    assert serialized == {
        "severity": "warning",
        "start_date": "2026-07-11",
        "end_date": "2026-07-13",
        "peak_date": "2026-07-12",
        "peak_temp_c": 35.2,
        "threshold_c": 28.0,
        "excess_c": 7.2,
        "hot_days_count": 3,
        "days_until_start": 1,
        "cooling_limited": True,
        "recommendations": [
            "shift_lights_to_night",
            "pre_cool_lung_room",
            "dim_grow_light",
            "plan_phase_or_harvest_timing",
        ],
        "suggested_lights_on_time": "21:00",
        "source_entity_id": "weather.home",
    }

    en_summary = format_heat_wave_summary(advisory_multi, lang="en")
    assert "3 hot days up to 35.2 °C" in en_summary
    assert "starting tomorrow" in en_summary
    assert "cooling capacity limited" in en_summary
    assert "gradually shift lights-on to night (e.g. 21:00)" in en_summary
    assert "shift_lights_on_time" not in en_summary
    assert "\nOptions:" in en_summary
    assert "AKF" not in en_summary

    de_summary = format_heat_wave_summary(advisory_multi, lang="de")
    assert "3 heiße Tage bis 35,2" in de_summary
    assert "ab morgen" in de_summary
    assert "Kühlkapazität begrenzt" in de_summary
    assert "Einschaltzeit schrittweise in die Nacht verschieben (z.\u00a0B. 21:00)" in de_summary
    assert "shift_lights_on_time" not in de_summary
    assert "\nOptionen:" in de_summary

    # Single-day spike today + shift without time + empty recommendations branch
    advisory_single = replace(
        advisory_multi,
        hot_days_count=1,
        days_until_start=0,
        cooling_limited=False,
        recommendations=("shift_lights_to_night",),
        suggested_lights_on_time=None,
    )
    single_en = format_heat_wave_summary(advisory_single, lang="en")
    assert "Peak 35.2 °C forecast starting today" in single_en
    assert "cooling capacity limited" not in single_en
    assert "gradually shift lights-on to night" in single_en
    assert "shift_lights_on_time" not in single_en

    advisory_future_empty = replace(
        advisory_multi,
        days_until_start=4,
        recommendations=(),
        suggested_lights_on_time=None,
    )
    assert format_heat_wave_recommendations(advisory_future_empty, lang="en") is None
    assert "in 4 days" in format_heat_wave_summary(advisory_future_empty, lang="en")
    assert serialize_heat_wave_advisory(advisory_future_empty)["suggested_lights_on_time"] is None

    hint = ActionHint(code="prepare_heat_wave", severity="warning", target_zone=ZoneKind.OUTDOOR)
    formatted_with_hw = format_action_hint(hint, lang="en", heat_wave=advisory_multi)
    assert formatted_with_hw["title"] == "Prepare for heat wave"
    assert formatted_with_hw["detail"] == en_summary
    formatted_fallback = format_action_hint(hint, lang="en", heat_wave=None)
    assert "Hot outdoor temperatures are forecast" in formatted_fallback["detail"]


# ---------------------------------------------------------------------------
# HA weather fetcher & cache unit tests
# ---------------------------------------------------------------------------


def test_weather_forecast_parser_helpers() -> None:
    tz_plus2 = timezone(timedelta(hours=2))
    assert _parse_forecast_date(
        datetime(2026, 7, 10, 23, 0, tzinfo=UTC), local_tz=tz_plus2
    ) == date(2026, 7, 11)
    assert _parse_forecast_date(datetime(2026, 7, 10, 23, 0, tzinfo=UTC), local_tz=None) is not None
    assert _parse_forecast_date(datetime(2026, 7, 10, 12, 0), local_tz=tz_plus2) == date(
        2026, 7, 10
    )
    assert _parse_forecast_date(date(2026, 7, 12), local_tz=tz_plus2) == date(2026, 7, 12)
    assert _parse_forecast_date("2026-07-13", local_tz=tz_plus2) == date(2026, 7, 13)
    assert _parse_forecast_date("not-a-date", local_tz=tz_plus2) is None
    assert _parse_forecast_date("", local_tz=tz_plus2) is None
    assert _parse_forecast_date(123, local_tz=tz_plus2) is None

    assert _extract_entity_forecast_list(None, "weather.home") is None
    assert (
        _extract_entity_forecast_list({"weather.other": {"forecast": []}}, "weather.home") is None
    )
    assert _extract_entity_forecast_list({"WEATHER.HOME": {"forecast": []}}, "weather.home") == []
    assert _extract_entity_forecast_list({"weather.home": "bad"}, "weather.home") is None
    assert (
        _extract_entity_forecast_list({"weather.home": {"forecast": "bad"}}, "weather.home") is None
    )

    # Invalid entries are skipped; valid ones aggregated properly.
    parsed = _parse_forecast_entries(
        [
            "not-a-mapping",
            {"datetime": "invalid", "temperature": 30.0},
            {"datetime": "2026-07-10", "temperature": "bad"},
            {"datetime": "2026-07-10", "temperature": 999.0},
            {"datetime": "2026-07-10", "temperature": 30.0, "templow": 18.0, "humidity": 50},
            {"datetime": "2026-07-10", "temperature": 32.0, "templow": 19.0, "humidity": 60},
            {"datetime": "2026-07-10", "temperature": 31.0, "templow": 17.5, "humidity": 150},
            {"datetime": "2026-07-11", "temperature": 29.0},
        ],
        entity_id="weather.home",
        temp_unit="°C",
        local_tz=UTC,
        is_daily=True,
        is_sub_daily=False,
    )
    assert parsed is not None
    assert len(parsed.days) == 2
    assert parsed.days[0] == WeatherForecastDay(
        forecast_date=date(2026, 7, 10),
        high_temp_c=32.0,
        low_temp_c=17.5,
        humidity_pct=55.0,
    )
    assert parsed.days[1] == WeatherForecastDay(
        forecast_date=date(2026, 7, 11),
        high_temp_c=29.0,
        low_temp_c=None,
        humidity_pct=None,
    )
    assert (
        _parse_forecast_entries(
            [{"datetime": "2026-07-10", "temperature": None}],
            entity_id="weather.home",
            temp_unit="°C",
            local_tz=UTC,
            is_daily=True,
            is_sub_daily=False,
        )
        is None
    )


async def test_weather_forecast_cache_daily_hourly_fahrenheit_and_invalidation(
    hass: HomeAssistant,
) -> None:
    calls: list[dict[str, Any]] = []
    response_holder: list[dict[str, Any]] = [{}]
    error_holder: list[Exception | None] = [None]

    async def _handle_get_forecasts(call: ServiceCall) -> dict[str, Any]:
        calls.append(dict(call.data))
        if error_holder[0] is not None:
            raise error_holder[0]
        return response_holder[0]

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_get_forecasts,
        supports_response=SupportsResponse.ONLY,
    )
    cache = WeatherForecastCache()

    # Non-weather entity (sensor.*) returns None with zero service calls.
    assert (
        await cache.async_get_outdoor_forecast(
            hass, "sensor.outdoor_temp", now_utc=_BASE_UTC, local_dt=_BASE_UTC
        )
        is None
    )
    assert len(calls) == 0

    # Daily forecast with Fahrenheit conversion & 30-min cache hit.
    hass.states.async_set(
        "weather.us_home",
        "sunny",
        {
            "temperature": 86.0,
            "temperature_unit": "°F",
            "supported_features": int(
                WeatherEntityFeature.FORECAST_DAILY | WeatherEntityFeature.FORECAST_HOURLY
            ),
        },
    )
    response_holder[0] = {
        "weather.us_home": {
            "forecast": [
                {"datetime": "2026-07-11T12:00:00+00:00", "temperature": 95.0, "templow": 68.0},
                {"datetime": "2026-07-12T12:00:00+00:00", "temperature": 96.8, "templow": 71.6},
            ]
        }
    }
    res1 = await cache.async_get_outdoor_forecast(
        hass, "weather.us_home", now_utc=_BASE_UTC, local_dt=_BASE_UTC
    )
    assert res1 is not None
    assert len(calls) == 1
    assert calls[0]["type"] == "daily"
    assert res1.days[0].high_temp_c == 35.0
    assert res1.days[0].low_temp_c == 20.0
    assert res1.days[1].high_temp_c == 36.0

    # Within 30 min -> cache hit (no new service call).
    res2 = await cache.async_get_outdoor_forecast(
        hass,
        "weather.us_home",
        now_utc=_BASE_UTC + timedelta(minutes=20),
        local_dt=_BASE_UTC + timedelta(minutes=20),
    )
    assert res2 == res1
    assert len(calls) == 1

    # Entity change invalidates cache immediately and supports hourly aggregation fallback.
    hass.states.async_set(
        "weather.hourly_only",
        "sunny",
        {
            "temperature": 28.0,
            "temperature_unit": "°C",
            "supported_features": int(WeatherEntityFeature.FORECAST_HOURLY),
        },
    )
    response_holder[0] = {
        "weather.hourly_only": {
            "forecast": [
                {"datetime": "2026-07-11T08:00:00+00:00", "temperature": 24.0, "humidity": 60},
                {"datetime": "2026-07-11T15:00:00+00:00", "temperature": 33.5, "humidity": 40},
            ]
        }
    }
    res_hourly = await cache.async_get_outdoor_forecast(
        hass,
        "weather.hourly_only",
        now_utc=_BASE_UTC + timedelta(minutes=21),
        local_dt=_BASE_UTC + timedelta(minutes=21),
    )
    assert res_hourly is not None
    assert len(calls) == 2
    assert calls[1]["type"] == "hourly"
    assert res_hourly.days[0] == WeatherForecastDay(
        forecast_date=date(2026, 7, 11),
        high_temp_c=33.5,
        low_temp_c=24.0,
        humidity_pct=50.0,
    )

    # Error after refresh interval -> fail-silent, 10-min backoff, stale cache retained (< 6h).
    error_holder[0] = HomeAssistantError("provider down")
    t_40m = _BASE_UTC + timedelta(minutes=60)
    res_stale = await cache.async_get_outdoor_forecast(
        hass, "weather.hourly_only", now_utc=t_40m, local_dt=t_40m
    )
    assert res_stale == res_hourly
    assert len(calls) == 3

    # During 10-min backoff -> zero service calls, still returns stale cache.
    t_45m = t_40m + timedelta(minutes=5)
    assert (
        await cache.async_get_outdoor_forecast(
            hass, "weather.hourly_only", now_utc=t_45m, local_dt=t_45m
        )
        == res_hourly
    )
    assert len(calls) == 3

    # Past 6h max stale -> returns None on error without raising.
    t_7h = _BASE_UTC + timedelta(hours=7)
    assert (
        await cache.async_get_outdoor_forecast(
            hass, "weather.hourly_only", now_utc=t_7h, local_dt=t_7h
        )
        is None
    )
    assert len(calls) == 4


async def test_weather_forecast_cache_unsupported_missing_and_malformed(
    hass: HomeAssistant,
) -> None:
    cache = WeatherForecastCache()

    # Missing entity / missing service -> returns None silently without calling service.
    assert (
        await cache.async_get_outdoor_forecast(
            hass, "weather.missing", now_utc=_BASE_UTC, local_dt=_BASE_UTC
        )
        is None
    )

    calls: list[dict[str, Any]] = []

    async def _handle_bad_payload(call: ServiceCall) -> dict[str, Any]:
        calls.append(dict(call.data))
        return {"weather.bad": {"unexpected": True}}

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_bad_payload,
        supports_response=SupportsResponse.ONLY,
    )

    # Unsupported features -> skips service call completely.
    hass.states.async_set(
        "weather.no_forecast",
        "sunny",
        {"supported_features": 0},
    )
    assert (
        await cache.async_get_outdoor_forecast(
            hass, "weather.no_forecast", now_utc=_BASE_UTC, local_dt=_BASE_UTC
        )
        is None
    )
    assert len(calls) == 0

    # Malformed service response -> returns None silently & sets backoff.
    hass.states.async_set(
        "weather.bad",
        "sunny",
        {"supported_features": int(WeatherEntityFeature.FORECAST_DAILY)},
    )
    assert (
        await cache.async_get_outdoor_forecast(
            hass, "weather.bad", now_utc=_BASE_UTC, local_dt=_BASE_UTC
        )
        is None
    )
    assert len(calls) == 1

    # Timeout during weather.get_forecasts -> fails silently.
    async def _handle_timeout(call: ServiceCall) -> dict[str, Any]:
        del call
        raise TimeoutError

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_timeout,
        supports_response=SupportsResponse.ONLY,
    )
    hass.states.async_set(
        "weather.slow",
        "sunny",
        {"supported_features": int(WeatherEntityFeature.FORECAST_DAILY)},
    )
    assert (
        await cache.async_get_outdoor_forecast(
            hass, "weather.slow", now_utc=_BASE_UTC, local_dt=_BASE_UTC
        )
        is None
    )


# ---------------------------------------------------------------------------
# End-to-end Home Assistant coordinator, entity, digest, calendar & WS tests
# ---------------------------------------------------------------------------


async def test_end_to_end_heat_wave_surfaces_and_fail_silent(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-10T12:00:00+00:00")

    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("sensor.room_t", "22.5")
    hass.states.async_set("sensor.room_h", "50.0")
    hass.states.async_set("light.led", "on")
    hass.states.async_set(
        "weather.forecast_home",
        "sunny",
        {
            "temperature": 28.0,
            "humidity": 44,
            "temperature_unit": "°C",
            "supported_features": int(WeatherEntityFeature.FORECAST_DAILY),
        },
    )

    forecast_state: dict[str, Any] = {
        "days": [
            {"datetime": "2026-07-11T12:00:00+00:00", "temperature": 33.4, "templow": 20.0},
            {"datetime": "2026-07-12T12:00:00+00:00", "temperature": 35.1, "templow": 21.0},
        ],
        "fail": False,
    }

    async def _handle_get_forecasts(call: ServiceCall) -> dict[str, Any]:
        del call
        if forecast_state["fail"]:
            raise HomeAssistantError("weather API offline")
        return {"weather.forecast_home": {"forecast": forecast_state["days"]}}

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_get_forecasts,
        supports_response=SupportsResponse.ONLY,
    )

    entry = make_growbox_entry(
        name="Summer Tent",
        grow_light="light.led",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        options={CONF_OUTDOOR_WEATHER_ENTITY: "weather.forecast_home"},
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Summer Lung Room",
                "data": {
                    CONF_ROOM_NAME: "Summer Lung Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    assert coord.data.sensor_degraded is False
    assert coord.data.device_fault_reasons == ()
    assert coord.data.result.heat_wave_advisory is not None

    ent_reg = er.async_get(hass)
    status_eid = ent_reg.async_get_entity_id(
        "sensor", "kraut_control", entity_unique_id(entry.entry_id, "status")
    )
    hint_eid = ent_reg.async_get_entity_id(
        "binary_sensor", "kraut_control", entity_unique_id(entry.entry_id, "action_hint_active")
    )
    assert status_eid is not None
    assert hint_eid is not None

    # 1. Status sensor & action_hint_active binary sensor attributes
    status_state = hass.states.get(status_eid)
    assert status_state is not None
    hw_attr = status_state.attributes.get("heat_wave_advisory")
    assert hw_attr is not None
    assert hw_attr["severity"] == "warning"
    assert hw_attr["start_date"] == "2026-07-11"
    assert hw_attr["end_date"] == "2026-07-12"
    assert hw_attr["peak_temp_c"] == 35.1
    assert hw_attr["suggested_lights_on_time"] == "21:00"
    assert any(h["code"] == "prepare_heat_wave" for h in status_state.attributes["action_hints"])

    hint_state = hass.states.get(hint_eid)
    assert hint_state is not None
    assert hint_state.state == "on"
    assert "prepare_heat_wave" in hint_state.attributes["hint_codes"]
    hw_hint = next(
        h for h in hint_state.attributes["active_hints"] if h["code"] == "prepare_heat_wave"
    )
    assert "35.1 °C" in hw_hint["detail"]

    # 2. Daily Grow Digest includes heat_wave_forecast todo
    digest = await async_build_daily_digest(hass, coord, language="en")
    todos_list = digest["todos"]
    assert isinstance(todos_list, list)
    todo_codes = [item["code"] for item in todos_list if isinstance(item, dict)]
    assert "heat_wave_forecast" in todo_codes

    # 3. Run-Plan Calendar emits Recorder-clean multi-day all-day event (exclusive end_date + 1)
    events_t1 = build_run_plan_events(hass, coord)
    hw_events_t1 = [ev for ev in events_t1 if ev.uid and ":heat_wave:" in ev.uid]
    assert len(hw_events_t1) == 1
    ev1 = hw_events_t1[0]
    assert ev1.start == date(2026, 7, 11)
    assert ev1.end == date(2026, 7, 13)
    assert ev1.summary == "Heat wave forecast (up to 35 °C)"
    assert ev1.description is not None and "Options:" in ev1.description
    # Stability across ticks (no ticking countdowns in summary/description)
    freezer.move_to("2026-07-10T12:15:00+00:00")
    events_t2 = build_run_plan_events(hass, coord)
    ev2 = next(ev for ev in events_t2 if ev.uid and ":heat_wave:" in ev.uid)
    assert ev2 == ev1

    # Calendar event without recommendations uses base description template
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            heat_wave_advisory=replace(coord.data.result.heat_wave_advisory, recommendations=()),
        ),
    )
    ev_no_recs = next(
        ev for ev in build_run_plan_events(hass, coord) if ev.uid and ":heat_wave:" in ev.uid
    )
    assert ev_no_recs.description is not None and "Options:" not in ev_no_recs.description

    # 4. Overview & Status Telemetry WS payloads surface prepare_heat_wave via action_hints
    # and omit the removed redundant heat_wave_advisory WS field (sensor attribute stays canonical).
    overview = build_growbox_overview_response(hass, growbox="Summer Tent", language="en")
    assert overview["found"] is True
    assert "heat_wave_advisory" not in overview["status"]
    assert any(h["code"] == "prepare_heat_wave" for h in overview["status"].get("action_hints", []))

    telemetry = build_status_telemetry_response(hass, growbox="Summer Tent", language="en")
    assert telemetry["found"] is True
    assert "heat_wave_advisory" not in telemetry

    # 5. Once heat wave clears, advisory keys are OMITTED everywhere (zero churn)
    forecast_state["days"] = [
        {"datetime": "2026-07-11T12:00:00+00:00", "temperature": 22.0},
    ]
    freezer.move_to("2026-07-10T13:00:00+00:00")
    hass.states.async_set("sensor.t1", "24.6")
    hass.states.async_set("sensor.h1", "52.1")
    hass.states.async_set("sensor.room_t", "22.6")
    hass.states.async_set("sensor.room_h", "50.1")
    await coord.async_refresh()
    await hass.async_block_till_done()

    assert coord.data.result.heat_wave_advisory is None
    status_clear = hass.states.get(status_eid)
    assert status_clear is not None
    assert "heat_wave_advisory" not in status_clear.attributes
    assert (
        "heat_wave_advisory"
        not in build_growbox_overview_response(hass, growbox="Summer Tent", language="en")["status"]
    )
    assert "heat_wave_advisory" not in build_status_telemetry_response(
        hass, growbox="Summer Tent", language="en"
    )

    # 6. Weather service failure fails silently: zero sensor_degraded, zero device_faults!
    forecast_state["fail"] = True
    freezer.move_to("2026-07-10T14:00:00+00:00")
    hass.states.async_set("sensor.t1", "24.7")
    hass.states.async_set("sensor.h1", "52.2")
    hass.states.async_set("sensor.room_t", "22.7")
    hass.states.async_set("sensor.room_h", "50.2")
    await coord.async_refresh()
    await hass.async_block_till_done()

    assert coord.data.sensor_degraded is False
    assert coord.data.device_fault_reasons == ()
    assert coord.data.result.heat_wave_advisory is None


async def test_coordinator_detects_lung_room_cooler_capability(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-10T12:00:00+00:00")

    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("sensor.room_t", "22.5")
    hass.states.async_set("sensor.room_h", "50.0")
    hass.states.async_set(
        "climate.room_ac",
        "off",
        {"hvac_modes": ["off", "cool", "heat"], "current_temperature": 22.5},
    )
    hass.states.async_set(
        "weather.forecast_cool",
        "sunny",
        {
            "temperature": 28.0,
            "temperature_unit": "°C",
            "supported_features": int(WeatherEntityFeature.FORECAST_DAILY),
        },
    )

    async def _handle_get_forecasts(call: ServiceCall) -> dict[str, Any]:
        del call
        return {
            "weather.forecast_cool": {
                "forecast": [
                    {"datetime": "2026-07-11T12:00:00+00:00", "temperature": 30.0},
                    {"datetime": "2026-07-12T12:00:00+00:00", "temperature": 30.5},
                ]
            }
        }

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_get_forecasts,
        supports_response=SupportsResponse.ONLY,
    )

    entry = make_growbox_entry(
        name="Cooled Tent",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        options={CONF_OUTDOOR_WEATHER_ENTITY: "weather.forecast_cool"},
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "AC Lung Room",
                "data": {
                    CONF_ROOM_NAME: "AC Lung Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                    CONF_ROOM_CLIMATE: "climate.room_ac",
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    assert coord.data.snapshot.lung_room_has_cooler is True
    # 30.5 C is below the 32.0 C active-cooler threshold -> no false heat-wave advisory!
    assert coord.data.result.heat_wave_advisory is None


@pytest.mark.parametrize("tz_name", ["America/New_York", "America/Los_Angeles"])
async def test_daily_utc_midnight_preserves_calendar_date_in_negative_utc_timezones(
    hass: HomeAssistant,
    tz_name: str,
) -> None:
    """Daily 00:00Z timestamps keep their intended date while hourly/non-midnight convert locally."""
    local_tz = ZoneInfo(tz_name)
    await hass.config.async_set_time_zone(tz_name)

    # Daily UTC-midnight string and datetime keep their calendar date in UTC-4..UTC-8.
    assert _parse_forecast_date(
        "2026-07-11T00:00:00+00:00", local_tz=local_tz, is_daily=True
    ) == date(2026, 7, 11)
    assert _parse_forecast_date(
        datetime(2026, 7, 12, 0, 0, tzinfo=UTC), local_tz=local_tz, is_daily=True
    ) == date(2026, 7, 12)
    # Non-midnight UTC daily timestamps (e.g. 03:00Z -> previous evening in US) still convert locally.
    assert _parse_forecast_date(
        "2026-07-11T03:00:00+00:00", local_tz=local_tz, is_daily=True
    ) == date(2026, 7, 10)
    # Hourly / twice_daily at 00:00Z is a real instant (e.g. 20:00 EDT / 17:00 PDT previous day).
    assert _parse_forecast_date(
        "2026-07-11T00:00:00+00:00", local_tz=local_tz, is_daily=False
    ) == date(2026, 7, 10)

    calls: list[dict[str, Any]] = []

    async def _handle_get_forecasts(call: ServiceCall) -> dict[str, Any]:
        calls.append(dict(call.data))
        if call.data["type"] == "daily":
            return {
                "weather.open_meteo": {
                    "forecast": [
                        {"datetime": "2026-07-11T00:00:00+00:00", "temperature": 33.0},
                        {"datetime": "2026-07-12T00:00:00+00:00", "temperature": 35.0},
                    ]
                }
            }
        return {
            "weather.hourly_us": {
                "forecast": [
                    {"datetime": "2026-07-11T00:00:00+00:00", "temperature": 29.0},
                    {"datetime": "2026-07-11T18:00:00+00:00", "temperature": 34.0},
                ]
            }
        }

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_get_forecasts,
        supports_response=SupportsResponse.ONLY,
    )
    hass.states.async_set(
        "weather.open_meteo",
        "sunny",
        {
            "temperature_unit": "°C",
            "supported_features": int(WeatherEntityFeature.FORECAST_DAILY),
        },
    )
    hass.states.async_set(
        "weather.hourly_us",
        "sunny",
        {
            "temperature_unit": "°C",
            "supported_features": int(WeatherEntityFeature.FORECAST_HOURLY),
        },
    )

    now_utc = datetime(2026, 7, 10, 16, 0, tzinfo=UTC)
    local_dt = now_utc.astimezone(local_tz)
    cache = WeatherForecastCache()

    daily_res = await cache.async_get_outdoor_forecast(
        hass, "weather.open_meteo", now_utc=now_utc, local_dt=local_dt
    )
    assert daily_res is not None
    assert [d.forecast_date for d in daily_res.days] == [date(2026, 7, 11), date(2026, 7, 12)]

    hourly_res = await cache.async_get_outdoor_forecast(
        hass, "weather.hourly_us", now_utc=now_utc, local_dt=local_dt
    )
    assert hourly_res is not None
    assert [d.forecast_date for d in hourly_res.days] == [date(2026, 7, 10), date(2026, 7, 11)]


async def test_weather_forecast_cache_prefers_twice_daily_and_aggregates_highs_lows(
    hass: HomeAssistant,
) -> None:
    """Entities with FORECAST_TWICE_DAILY (e.g. NWS) prefer twice_daily over hourly and aggregate cleanly."""
    ny_tz = ZoneInfo("America/New_York")
    await hass.config.async_set_time_zone("America/New_York")

    calls: list[dict[str, Any]] = []

    async def _handle_get_forecasts(call: ServiceCall) -> dict[str, Any]:
        calls.append(dict(call.data))
        eid = str(call.data["entity_id"])
        return {
            eid: {
                "forecast": [
                    {
                        "datetime": "2026-07-11T06:00:00-04:00",
                        "is_daytime": True,
                        "temperature": 95.0,
                        "humidity": 48,
                    },
                    {
                        "datetime": "2026-07-11T18:00:00-04:00",
                        "is_daytime": False,
                        "temperature": 71.6,
                        "humidity": 68,
                    },
                    {
                        "datetime": "2026-07-12T06:00:00-04:00",
                        "is_daytime": True,
                        "temperature": 96.8,
                        "humidity": 50,
                    },
                    {
                        "datetime": "2026-07-12T18:00:00-04:00",
                        "is_daytime": False,
                        "temperature": 73.4,
                        "humidity": 70,
                    },
                ]
            }
        }

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_get_forecasts,
        supports_response=SupportsResponse.ONLY,
    )

    now_utc = datetime(2026, 7, 10, 16, 0, tzinfo=UTC)
    local_dt = now_utc.astimezone(ny_tz)
    cache = WeatherForecastCache()

    # 1) FORECAST_TWICE_DAILY only
    hass.states.async_set(
        "weather.nws_twice_only",
        "sunny",
        {
            "temperature_unit": "°F",
            "supported_features": int(WeatherEntityFeature.FORECAST_TWICE_DAILY),
        },
    )
    res_only = await cache.async_get_outdoor_forecast(
        hass, "weather.nws_twice_only", now_utc=now_utc, local_dt=local_dt
    )
    assert res_only is not None
    assert calls[-1]["type"] == "twice_daily"
    assert res_only.days == (
        WeatherForecastDay(
            forecast_date=date(2026, 7, 11),
            high_temp_c=35.0,
            low_temp_c=22.0,
            humidity_pct=58.0,
        ),
        WeatherForecastDay(
            forecast_date=date(2026, 7, 12),
            high_temp_c=36.0,
            low_temp_c=23.0,
            humidity_pct=60.0,
        ),
    )

    # 2) FORECAST_TWICE_DAILY | FORECAST_HOURLY prefers twice_daily over hourly
    hass.states.async_set(
        "weather.nws_twice_and_hourly",
        "sunny",
        {
            "temperature_unit": "°F",
            "supported_features": int(
                WeatherEntityFeature.FORECAST_TWICE_DAILY | WeatherEntityFeature.FORECAST_HOURLY
            ),
        },
    )
    res_combo = await cache.async_get_outdoor_forecast(
        hass, "weather.nws_twice_and_hourly", now_utc=now_utc, local_dt=local_dt
    )
    assert res_combo is not None
    assert calls[-1]["type"] == "twice_daily"
    assert len(res_combo.days) == 2

    # 3) FORECAST_DAILY | FORECAST_TWICE_DAILY still prefers daily
    hass.states.async_set(
        "weather.daily_and_twice",
        "sunny",
        {
            "temperature_unit": "°F",
            "supported_features": int(
                WeatherEntityFeature.FORECAST_DAILY | WeatherEntityFeature.FORECAST_TWICE_DAILY
            ),
        },
    )
    await cache.async_get_outdoor_forecast(
        hass, "weather.daily_and_twice", now_utc=now_utc, local_dt=local_dt
    )
    assert calls[-1]["type"] == "daily"


def test_engine_contiguous_heat_wave_streaks_and_multi_streak_selection() -> None:
    """Non-consecutive mild warm days never merge; qualifying streaks prefer warning then earliest."""
    # 1) Day 0 mild (28.1 C) + 4 cool days + Day 5 mild (28.1 C) -> NOT a 6-day heat wave!
    non_contiguous = (
        WeatherForecastDay(_TODAY, 28.1),
        WeatherForecastDay(_TODAY + timedelta(days=1), 22.0),
        WeatherForecastDay(_TODAY + timedelta(days=2), 21.0),
        WeatherForecastDay(_TODAY + timedelta(days=3), 22.5),
        WeatherForecastDay(_TODAY + timedelta(days=4), 23.0),
        WeatherForecastDay(_TODAY + timedelta(days=5), 28.1),
    )
    assert (
        evaluate_heat_wave_advisory(_make_snapshot(forecast_days=non_contiguous), _make_result())
        is None
    )

    # 2) Isolated mild Day 0 followed by cool Day 1 and qualifying Days 2-3 -> streak is ONLY Days 2-3.
    isolated_then_streak = (
        WeatherForecastDay(_TODAY, 28.5),
        WeatherForecastDay(_TODAY + timedelta(days=1), 22.0),
        WeatherForecastDay(_TODAY + timedelta(days=2), 29.0),
        WeatherForecastDay(_TODAY + timedelta(days=3), 29.5),
    )
    adv_streak = evaluate_heat_wave_advisory(
        _make_snapshot(forecast_days=isolated_then_streak), _make_result()
    )
    assert adv_streak is not None
    assert adv_streak.start_date == _TODAY + timedelta(days=2)
    assert adv_streak.end_date == _TODAY + timedelta(days=3)
    assert adv_streak.hot_days_count == 2
    assert adv_streak.days_until_start == 2
    assert adv_streak.peak_temp_c == 29.5

    # 3) Multiple qualifying streaks: warning beats info even if info starts earlier.
    cooler = ActuatorStateSnapshot("climate.tent_ac", ActuatorRole.COOLER, is_on=False)
    # Threshold with cooler in Early Flower is 32.0 C:
    # Days 0-1 (33.0, 33.5) -> info; Day 2 cool; Day 4 (35.5, excess +3.5) -> warning.
    info_then_warning = (
        WeatherForecastDay(_TODAY, 33.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 33.5),
        WeatherForecastDay(_TODAY + timedelta(days=2), 24.0),
        WeatherForecastDay(_TODAY + timedelta(days=4), 35.5),
    )
    adv_warn_wins = evaluate_heat_wave_advisory(
        _make_snapshot(actuators=(cooler,), forecast_days=info_then_warning),
        _make_result(),
    )
    assert adv_warn_wins is not None
    assert adv_warn_wins.severity == "warning"
    assert adv_warn_wins.start_date == _TODAY + timedelta(days=4)
    assert adv_warn_wins.end_date == _TODAY + timedelta(days=4)
    assert adv_warn_wins.hot_days_count == 1

    # 4) Two streaks of equal severity pick the earliest start_date.
    two_warnings = (
        WeatherForecastDay(_TODAY, 32.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 32.5),
        WeatherForecastDay(_TODAY + timedelta(days=2), 22.0),
        WeatherForecastDay(_TODAY + timedelta(days=3), 36.0),
        WeatherForecastDay(_TODAY + timedelta(days=4), 37.0),
    )
    adv_earliest = evaluate_heat_wave_advisory(
        _make_snapshot(forecast_days=two_warnings), _make_result()
    )
    assert adv_earliest is not None
    assert adv_earliest.severity == "warning"
    assert adv_earliest.start_date == _TODAY
    assert adv_earliest.end_date == _TODAY + timedelta(days=1)
    assert adv_earliest.peak_temp_c == 32.5
    assert adv_earliest.hot_days_count == 2


def test_engine_custom_zero_hour_dark_recipe_uses_night_temp_and_skips_light_recs() -> None:
    """Custom 0-hour dark recipes use night_temp_c.high and never recommend dimming or shifting lights."""
    base_snap = _make_snapshot(
        phase=GrowthPhase.EARLY_FLOWER,
        actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, is_on=False),),
        forecast_days=(
            WeatherForecastDay(_TODAY, 29.0),
            WeatherForecastDay(_TODAY + timedelta(days=1), 29.5),
        ),
    )
    # Give day_temp_c.high a much higher value (30.0 -> threshold 32.0) than night_temp_c.high
    # (22.0 -> threshold 28.0) so we prove night_temp_c.high is selected when hours_on == 0.0.
    dark_targets = replace(
        base_snap.targets,
        hours_on=0.0,
        hours_off=24.0,
        lock_light_off=False,
        day_temp_c=replace(base_snap.targets.day_temp_c, low=24.0, high=30.0),
        night_temp_c=replace(base_snap.targets.night_temp_c, low=18.0, high=22.0),
    )
    dark_snap = replace(base_snap, targets=dark_targets)
    adv = evaluate_heat_wave_advisory(dark_snap, _make_result())
    assert adv is not None
    assert adv.threshold_c == 28.0
    assert "dim_grow_light" not in adv.recommendations
    assert "shift_lights_to_night" not in adv.recommendations

    # Non-finite hours_on (NaN) is also treated safely as dark-only.
    nan_snap = replace(base_snap, targets=replace(dark_targets, hours_on=math.nan))
    adv_nan = evaluate_heat_wave_advisory(nan_snap, _make_result())
    assert adv_nan is not None
    assert adv_nan.threshold_c == 28.0
    assert "dim_grow_light" not in adv_nan.recommendations


def test_lung_reconcile_excluded_unavailable_and_heat_only_cooler_set_cooling_limited() -> None:
    """Excluded, unavailable, or refined heat-only Lung-Room coolers resolve cooling_limited=True."""
    days_30 = (
        WeatherForecastDay(_TODAY, 30.0),
        WeatherForecastDay(_TODAY + timedelta(days=1), 30.5),
    )
    snap_optimistic = _make_snapshot(
        phase=GrowthPhase.EARLY_FLOWER,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0),
        lung_room_has_cooler=True,
        forecast_days=days_30,
    )
    base_res = evaluate_tick(snap_optimistic)
    # Before reconciliation, optimistic lung_room_has_cooler=True kept threshold at 32.0 C -> None.
    assert base_res.heat_wave_advisory is None

    idle_arb = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="growbox",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        status=LungRoomStatus.IDLE,
        commands=(),
    )

    # 1) Cold-boot refined heat-only climate entity (targets.cooler_id is now None)
    rec_heat_only = reconcile_lung_room_assist(
        base_res,
        snapshot=snap_optimistic,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(heater_id="climate.room_heat_only", cooler_id=None),
            arbitration=idle_arb,
        ),
    )
    assert rec_heat_only.heat_wave_advisory is not None
    assert rec_heat_only.heat_wave_advisory.cooling_limited is True

    # 2) Excluded Lung-Room cooler
    rec_excluded = reconcile_lung_room_assist(
        base_res,
        snapshot=snap_optimistic,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(cooler_id="climate.room_ac"),
            arbitration=idle_arb,
            paused_actuator_ids=frozenset({"climate.room_ac"}),
            excluded_actuator_ids=frozenset({"climate.room_ac"}),
        ),
    )
    assert rec_excluded.heat_wave_advisory is not None
    assert rec_excluded.heat_wave_advisory.cooling_limited is True

    # 3) Unavailable Lung-Room cooler
    rec_unavail = reconcile_lung_room_assist(
        base_res,
        snapshot=snap_optimistic,
        assist=LungRoomAssistContext(
            targets=SharedLungRoomTargets(cooler_id="climate.room_ac"),
            arbitration=idle_arb,
            unavailable_actuator_ids=frozenset({"climate.room_ac"}),
        ),
    )
    assert rec_unavail.heat_wave_advisory is not None
    assert rec_unavail.heat_wave_advisory.cooling_limited is True


async def test_coordinator_heat_only_excluded_and_unavailable_lung_room_cooler_same_tick(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """End-to-end: cold-boot heat-only, unavailable, and excluded Lung-Room coolers resolve cooling_limited=True."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-10T12:00:00+00:00")

    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("sensor.room_t", "22.5")
    hass.states.async_set("sensor.room_h", "50.0")
    # Cold-boot: climate.room_ac starts unavailable -> then comes online as heat-only!
    hass.states.async_set("climate.room_ac", "unavailable")
    hass.states.async_set(
        "weather.forecast_c6",
        "sunny",
        {
            "temperature": 28.0,
            "temperature_unit": "°C",
            "supported_features": int(WeatherEntityFeature.FORECAST_DAILY),
        },
    )

    async def _handle_get_forecasts(call: ServiceCall) -> dict[str, Any]:
        del call
        return {
            "weather.forecast_c6": {
                "forecast": [
                    {"datetime": "2026-07-11T12:00:00+00:00", "temperature": 30.0},
                    {"datetime": "2026-07-12T12:00:00+00:00", "temperature": 30.5},
                ]
            }
        }

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_get_forecasts,
        supports_response=SupportsResponse.ONLY,
    )

    entry = make_growbox_entry(
        name="Room Cooler Edge Tent",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        options={CONF_OUTDOOR_WEATHER_ENTITY: "weather.forecast_c6"},
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Room",
                "data": {
                    CONF_ROOM_NAME: "Shared Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                    CONF_ROOM_CLIMATE: "climate.room_ac",
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    # 1) Unavailable cooler on setup tick -> cooling_limited=True immediately!
    assert coord.data is not None
    assert coord.data.snapshot.lung_room_has_cooler is False
    assert coord.data.result.heat_wave_advisory is not None
    assert coord.data.result.heat_wave_advisory.cooling_limited is True

    # 2) Thermostat comes online as heat-only -> post-capability-sync refines cooler_id=None on the same tick!
    hass.states.async_set(
        "climate.room_ac",
        "heat",
        {"hvac_modes": ["off", "heat"], "current_temperature": 22.5},
    )
    freezer.move_to("2026-07-10T12:01:00+00:00")
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert coord.data.result.heat_wave_advisory is not None
    assert coord.data.result.heat_wave_advisory.cooling_limited is True

    # 3) Thermostat supports cooling, then gets explicitly excluded -> cooling_limited=True immediately!
    hass.states.async_set(
        "climate.room_ac",
        "off",
        {"hvac_modes": ["off", "heat", "cool"], "current_temperature": 22.5},
    )
    freezer.move_to("2026-07-10T12:02:00+00:00")
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert coord.data.result.heat_wave_advisory is None

    assert coord.domain_arbiter.set_room_exclusion(coord.room_key, "climate.room_ac", None) is True
    freezer.move_to("2026-07-10T12:03:00+00:00")
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert coord.data.snapshot.lung_room_has_cooler is False
    assert coord.data.result.heat_wave_advisory is not None
    assert coord.data.result.heat_wave_advisory.cooling_limited is True


async def test_heat_wave_advisory_suppresses_timing_recommendation_for_mother_runs(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Mother-mode runs suppress plan_phase_or_harvest_timing during Late Veg heat waves."""
    from custom_components.kraut_control.engine import RunType

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-10T12:00:00+00:00")

    forecast = OutdoorWeatherForecast(
        entity_id="weather.forecast_home",
        days=(
            WeatherForecastDay(forecast_date=date(2026, 7, 11), high_temp_c=33.5),
            WeatherForecastDay(forecast_date=date(2026, 7, 12), high_temp_c=34.5),
        ),
    )
    std_snap = _make_snapshot(phase=GrowthPhase.LATE_VEG, forecast_days=forecast.days)
    std_res = evaluate_tick(std_snap)
    assert std_res.heat_wave_advisory is not None
    assert "plan_phase_or_harvest_timing" in std_res.heat_wave_advisory.recommendations

    mother_snap = replace(std_snap, run_type=RunType.MOTHER)
    mother_res = evaluate_tick(mother_snap)
    assert mother_res.heat_wave_advisory is not None
    assert "plan_phase_or_harvest_timing" not in mother_res.heat_wave_advisory.recommendations

    # End-to-end coordinator tick populates TickSnapshot.run_type from stored run metadata.
    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "55.0")
    entry = make_growbox_entry(
        name="Mother Heatwave Tent",
        initial_phase=GrowthPhase.LATE_VEG.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    await coord.async_start_new_run(run_type=RunType.MOTHER, initial_phase=GrowthPhase.LATE_VEG)
    assert coord.data is not None
    assert coord.data.snapshot.run_type is RunType.MOTHER
