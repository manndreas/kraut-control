"""Pure 5-tier priority climate, photoperiod, tending, drying, and curing controller."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime, time, timedelta
from typing import Final

from ..coercion import (
    clamp_finite_float,
    dedupe_entity_ids,
    ensure_utc,
    is_finite_number,
    safe_ensure_utc,
    strict_finite_float,
)
from ..const import (
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
    DEFAULT_TICK_INTERVAL_SECONDS,
)
from .action_hints import compute_action_hints
from .climate_plan import (
    ClimatePlanResult,
    compute_climate_and_fan_plan,
)
from .counters import (
    CounterUpdateInput,
    update_counters,
)
from .lighting import (
    LightScheduleDecision,
    LightScheduleParams,
    append_light_power_and_dark_guards,
    evaluate_light_schedule,
)
from .lung_demand import fire_shutdown_lung_demand, standby_lung_demand
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerStatus,
    FireShutdownLatch,
    FireShutdownOriginZone,
    GrowthPhase,
    LightsOnShiftState,
    OperatingMode,
    PriorityTier,
    SafetyEvent,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    by_role,
    deduplicate_commands,
    is_standby_tick,
)
from .photoperiod import (
    PhotoperiodWindow,
    advance_lights_on_shift,
    evaluate_effective_photoperiod,
    time_to_minutes,
)
from .power_faults import (
    check_empty_tank_wattage,
    evaluate_actuator_power_faults,
)
from .psychrometrics import compute_psychrometrics
from .tick_status import (
    TickContext,
    capped_tick_dt_seconds,
    compute_raw_dt_seconds,
    debounced_contact_open,
    evaluate_curing_containers,
    format_advisor_summary,
    zone_metrics,
)
from .weather_forecast import evaluate_heat_wave_advisory

__all__ = [
    "evaluate_tick",
]

_MAX_CONTACT_DEBOUNCE_SECONDS: Final = 86400.0
_LEVEL_OFF_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {
        ActuatorRole.GROW_LIGHT,
        ActuatorRole.EXHAUST_FAN,
        ActuatorRole.CIRCULATION_FAN,
        ActuatorRole.IRRIGATION_VALVE,
        ActuatorRole.ROOM_VENTILATION,
    }
)


def _resolve_fire_shutdown_latch(
    snapshot: TickSnapshot,
    *,
    now: datetime,
    growbox_id: str,
) -> FireShutdownLatch | None:
    """Resolve persistent P0 fire shutdown latch from live detectors and prior latch state.

    The pure engine latches on live alarms and accumulates newly tripped detectors,
    but never auto-clears an active latch; acknowledgement is strictly manual.
    """
    prev = (
        snapshot.fire_shutdown_latch
        if (snapshot.fire_shutdown_latch is not None and snapshot.fire_shutdown_latch.active)
        else None
    )
    grow_alarm = snapshot.growbox.fire_alarm_active
    lung_alarm = snapshot.lung_room is not None and snapshot.lung_room.fire_alarm_active
    grow_ids = snapshot.growbox.fire_alarm_entity_ids if grow_alarm else ()
    lung_ids = (
        snapshot.lung_room.fire_alarm_entity_ids
        if (snapshot.lung_room is not None and lung_alarm)
        else ()
    )

    if grow_alarm or lung_alarm:
        prev_ids = prev.triggered_by_entities if prev is not None else ()
        merged_ids = dedupe_entity_ids(prev_ids, grow_ids, lung_ids)
        triggered_at = (
            ensure_utc(prev.triggered_at_utc)
            if (prev is not None and prev.triggered_at_utc is not None)
            else now
        )
        origin_zone: FireShutdownOriginZone = (
            prev.origin_zone
            if (prev is not None and prev.origin_zone is not None)
            else ("lung_room" if lung_alarm else "growbox")
        )
        source_growbox_id = (
            prev.source_growbox_id
            if (prev is not None and prev.source_growbox_id is not None)
            else (None if origin_zone == "lung_room" else growbox_id)
        )
        return FireShutdownLatch(
            active=True,
            triggered_at_utc=triggered_at,
            triggered_by_entities=merged_ids,
            origin_zone=origin_zone,
            source_growbox_id=source_growbox_id,
            room_key=prev.room_key if prev is not None else None,
        )

    if prev is not None:
        return FireShutdownLatch(
            active=True,
            triggered_at_utc=safe_ensure_utc(prev.triggered_at_utc),
            triggered_by_entities=dedupe_entity_ids(prev.triggered_by_entities),
            origin_zone=prev.origin_zone,
            source_growbox_id=prev.source_growbox_id,
            room_key=prev.room_key,
        )

    return None


@dataclass(frozen=True, slots=True)
class _PhotoperiodContext:
    """Resolved photoperiod window, shift step state, boundary crossings, and wakeup."""

    photo_win: PhotoperiodWindow
    next_light_transition_utc: datetime | None
    effective_hours_on: float
    crossed_lights_on: bool
    elapsed_since_lights_on_s: float
    elapsed_into_dark_s: float | None
    updated_shift: LightsOnShiftState | None
    completed_lights_on_time: time | None
    next_wakeup: datetime


@dataclass(frozen=True, slots=True)
class _TendingInspectionContext:
    """Debounced contacts, tending/maintenance pause state, inspection light, and wakeup."""

    last_door_open: datetime | None
    debounced_lung_window_open: bool
    tending_active: bool
    manual_maint_active: bool
    maint_just_expired: bool
    manual_inspection_active: bool
    inspection_just_expired: bool
    inspection_dark_cancelled: bool
    inspection_active: bool
    next_wakeup: datetime


def _sanitize_zone_env(zone: ZoneEnvironment) -> ZoneEnvironment:
    """Replace any non-finite environmental float on ``zone`` with ``None``."""
    temp = strict_finite_float(zone.temperature_c)
    rh = strict_finite_float(zone.relative_humidity_pct)
    leaf = strict_finite_float(zone.leaf_temperature_c)
    thermal = strict_finite_float(zone.thermal_temperature_c)
    mold_rh = strict_finite_float(zone.mold_relative_humidity_pct)
    mold_t = strict_finite_float(zone.mold_temperature_c)
    ppfd = strict_finite_float(zone.ppfd_umol)
    if (
        temp == zone.temperature_c
        and rh == zone.relative_humidity_pct
        and leaf == zone.leaf_temperature_c
        and thermal == zone.thermal_temperature_c
        and mold_rh == zone.mold_relative_humidity_pct
        and mold_t == zone.mold_temperature_c
        and ppfd == zone.ppfd_umol
    ):
        return zone
    return replace(
        zone,
        temperature_c=temp,
        relative_humidity_pct=rh,
        leaf_temperature_c=leaf,
        thermal_temperature_c=thermal,
        mold_relative_humidity_pct=mold_rh,
        mold_temperature_c=mold_t,
        ppfd_umol=ppfd,
    )


def _utc_dt_snapshot(snapshot: TickSnapshot) -> TickSnapshot:
    """Return ``snapshot`` with ``now_utc`` and ``counters.last_tick_utc`` normalized to UTC."""
    now = ensure_utc(snapshot.now_utc)
    last_tick = safe_ensure_utc(snapshot.counters.last_tick_utc)
    if now is snapshot.now_utc and last_tick is snapshot.counters.last_tick_utc:
        return snapshot
    return replace(
        snapshot,
        now_utc=now,
        counters=replace(snapshot.counters, last_tick_utc=last_tick),
    )


def _normalize_zone_contact_utc(zone: ZoneEnvironment | None) -> ZoneEnvironment | None:
    """Normalize ``zone.contact_open_since_utc`` to UTC when present and non-UTC."""
    if zone is None or zone.contact_open_since_utc is None:
        return zone
    since_utc = ensure_utc(zone.contact_open_since_utc)
    if since_utc is zone.contact_open_since_utc:
        return zone
    return replace(zone, contact_open_since_utc=since_utc)


def _finalize_tick_result(snapshot: TickSnapshot, result: TickResult) -> TickResult:
    """Attach read-only heat-wave advisory, action hints, and updated hint counters."""
    utc_snap = _utc_dt_snapshot(snapshot)
    advisory = evaluate_heat_wave_advisory(utc_snap, result)
    with_advisory = replace(result, heat_wave_advisory=advisory)
    hints, hinted_counters = compute_action_hints(utc_snap, with_advisory)
    return replace(with_advisory, action_hints=hints, counters=hinted_counters)


def _observed_light_level_pct(
    light_actuators: tuple[ActuatorStateSnapshot, ...],
) -> float | None:
    """Return the highest finite dim level among currently ON grow lights, preserving 0.0%."""
    lit_levels: list[float] = []
    for act in light_actuators:
        if not act.is_on:
            continue
        if act.level_pct is None:
            lit_levels.append(100.0)
        elif is_finite_number(act.level_pct):
            lit_levels.append(min(100.0, max(0.0, float(act.level_pct))))
    return max(lit_levels) if lit_levels else None


def _resolve_photoperiod_context(
    snapshot: TickSnapshot,
    *,
    now: datetime,
    raw_dt_seconds: float,
    next_wakeup: datetime,
) -> _PhotoperiodContext:
    """Advance any active lights-on shift and derive photoperiod timings and boundary flags."""
    cfg = snapshot.config
    targets = snapshot.targets
    updated_shift, completed_lights_on_time = advance_lights_on_shift(
        snapshot.counters.lights_on_shift,
        now_utc=now,
        local_dt=snapshot.local_dt,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
    )
    base_lights_on = completed_lights_on_time or cfg.lights_on_time
    photo_win, next_light_transition_utc, effective_lights_on_time, effective_hours_on = (
        evaluate_effective_photoperiod(
            local_time=snapshot.local_time,
            base_lights_on_time=base_lights_on,
            shift=updated_shift,
            hours_on=targets.hours_on,
            lock_light_off=targets.lock_light_off,
            pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
            local_dt=snapshot.local_dt,
            now_utc=now,
        )
    )
    if updated_shift is not None and updated_shift.next_step_at_utc is not None:
        shift_step_utc = ensure_utc(updated_shift.next_step_at_utc)
        if now < shift_step_utc < next_wakeup:
            next_wakeup = shift_step_utc

    # Prefer DST-aware minutes_into_period when a split day/night schedule has local_dt;
    # fall back to wall-clock modulo for 0h/24h/locked schedules.
    has_effective_split = not targets.lock_light_off and 0.0 < effective_hours_on < 24.0
    if has_effective_split and snapshot.local_dt is not None:
        elapsed_since_lights_on_s = (
            photo_win.minutes_into_period * 60.0
            if photo_win.is_lights_on
            else (effective_hours_on * 60.0 + photo_win.minutes_into_period) * 60.0
        )
    else:
        elapsed_since_lights_on_s = (
            (time_to_minutes(snapshot.local_time) - time_to_minutes(effective_lights_on_time))
            % 1440.0
        ) * 60.0
    crossed_lights_on = raw_dt_seconds > 0.0 and elapsed_since_lights_on_s < raw_dt_seconds
    elapsed_into_dark_s = (
        photo_win.minutes_into_period * 60.0
        if (not photo_win.is_lights_on and has_effective_split)
        else None
    )
    return _PhotoperiodContext(
        photo_win=photo_win,
        next_light_transition_utc=next_light_transition_utc,
        effective_hours_on=effective_hours_on,
        crossed_lights_on=crossed_lights_on,
        elapsed_since_lights_on_s=elapsed_since_lights_on_s,
        elapsed_into_dark_s=elapsed_into_dark_s,
        updated_shift=updated_shift,
        completed_lights_on_time=completed_lights_on_time,
        next_wakeup=next_wakeup,
    )


def _resolve_tending_and_inspection(
    snapshot: TickSnapshot,
    *,
    now: datetime,
    photo_win: PhotoperiodWindow,
    next_light_transition_utc: datetime | None,
    next_wakeup: datetime,
) -> _TendingInspectionContext:
    """Resolve debounced contacts, tending pauses, inspection lighting, and sub-tick wakeups."""
    cfg = snapshot.config
    targets = snapshot.targets
    window_delay_s = clamp_finite_float(
        cfg.window_open_delay_seconds, minimum=0.0, maximum=_MAX_CONTACT_DEBOUNCE_SECONDS
    )
    door_delay_s = (
        clamp_finite_float(
            cfg.tent_door_open_delay_seconds, minimum=0.0, maximum=_MAX_CONTACT_DEBOUNCE_SECONDS
        )
        if cfg.auto_tending_enabled
        else 0.0
    )
    debounced_lung_window_open, lung_win_wakeup = debounced_contact_open(
        _normalize_zone_contact_utc(snapshot.lung_room),
        now_utc=now,
        delay_seconds=window_delay_s,
    )
    debounced_tent_door_open, tent_door_wakeup = debounced_contact_open(
        _normalize_zone_contact_utc(snapshot.growbox),
        now_utc=now,
        delay_seconds=door_delay_s,
    )
    for pending_wakeup in (lung_win_wakeup, tent_door_wakeup):
        if pending_wakeup is not None and pending_wakeup < next_wakeup:
            next_wakeup = pending_wakeup

    last_door_open = safe_ensure_utc(snapshot.counters.last_door_open_utc)
    if debounced_tent_door_open:
        last_door_open = now

    maint_until = safe_ensure_utc(snapshot.maintenance_pause_until)
    manual_maint_active = maint_until is not None and maint_until > now
    maint_just_expired = maint_until is not None and maint_until <= now
    if maint_until is not None and now < maint_until < next_wakeup:
        next_wakeup = maint_until

    linger_s = clamp_finite_float(cfg.auto_tending_linger_seconds, minimum=0.0)
    # Restrict auto-tending to lights-on; dark openings still require explicit maintenance pause.
    auto_tending_active = (
        cfg.auto_tending_enabled
        and photo_win.is_lights_on
        and (
            debounced_tent_door_open
            or (
                last_door_open is not None
                and 0.0 <= (now - last_door_open).total_seconds() <= linger_s
            )
        )
    )
    tending_active = manual_maint_active or auto_tending_active

    # Read-only Advisor mode never engages inspection light; guarded flowering dark periods
    # must never be interrupted by inspection light.
    is_advisor = snapshot.operating_mode is OperatingMode.ADVISOR
    insp_until = safe_ensure_utc(snapshot.inspection_light_until)
    inspection_dark_blocked = targets.dark_period_light_leak_guard and not photo_win.is_lights_on
    inspection_dark_cancelled = (
        not is_advisor and insp_until is not None and insp_until > now and inspection_dark_blocked
    )
    manual_inspection_active = (
        not is_advisor
        and insp_until is not None
        and insp_until > now
        and not inspection_dark_blocked
    )
    inspection_just_expired = not is_advisor and insp_until is not None and insp_until <= now
    if manual_inspection_active and insp_until is not None and insp_until < next_wakeup:
        next_wakeup = insp_until

    inspection_active = manual_inspection_active or (
        not is_advisor and tending_active and photo_win.is_lights_on and cfg.inspection_dim_enabled
    )
    # Wake at the lights-off boundary so inspection lighting cuts cleanly before dark starts.
    if (
        inspection_active
        and targets.dark_period_light_leak_guard
        and next_light_transition_utc is not None
        and now < next_light_transition_utc < next_wakeup
    ):
        next_wakeup = next_light_transition_utc

    return _TendingInspectionContext(
        last_door_open=last_door_open,
        debounced_lung_window_open=debounced_lung_window_open,
        tending_active=tending_active,
        manual_maint_active=manual_maint_active,
        maint_just_expired=maint_just_expired,
        manual_inspection_active=manual_inspection_active,
        inspection_just_expired=inspection_just_expired,
        inspection_dark_cancelled=inspection_dark_cancelled,
        inspection_active=inspection_active,
        next_wakeup=next_wakeup,
    )


def _resolve_missing_temp_state(
    snapshot: TickSnapshot,
    *,
    now: datetime,
    is_lights_on: bool,
    temp_sensor_fault_confirmed: bool,
    next_wakeup: datetime,
) -> tuple[datetime | None, bool, datetime]:
    """Resolve active-light missing-temperature debounce timer, pending flag, and wakeup."""
    thermal_temp_c = (
        snapshot.growbox.thermal_temperature_c
        if snapshot.growbox.thermal_temperature_c is not None
        else snapshot.growbox.temperature_c
    )
    if (
        thermal_temp_c is not None
        or not is_lights_on
        or is_standby_tick(snapshot.operating_mode, snapshot.targets.phase)
    ):
        return None, False, next_wakeup

    prev_since = safe_ensure_utc(snapshot.counters.climate_loop.missing_temp_since_utc)
    if prev_since is not None and prev_since > now:
        prev_since = now
    missing_since = prev_since if prev_since is not None else now
    elapsed_s = max(0.0, (now - missing_since).total_seconds())
    debounce_s = clamp_finite_float(
        snapshot.config.missing_temp_debounce_seconds,
        minimum=0.0,
        maximum=_MAX_CONTACT_DEBOUNCE_SECONDS,
    )
    missing_temp_confirmed = (not snapshot.in_startup_grace) and (
        temp_sensor_fault_confirmed or elapsed_s >= debounce_s
    )
    missing_temp_pending = not missing_temp_confirmed
    if missing_temp_pending and not snapshot.in_startup_grace and debounce_s > 0.0:
        wakeup = missing_since + timedelta(seconds=debounce_s)
        if now < wakeup < next_wakeup:
            next_wakeup = wakeup
    return missing_since, missing_temp_pending, next_wakeup


def _evaluate_light_decision_and_guards(
    snapshot: TickSnapshot,
    *,
    photo: _PhotoperiodContext,
    tending: _TendingInspectionContext,
    light_actuators: tuple[ActuatorStateSnapshot, ...],
    current_light_pct: float | None,
    last_tick_utc: datetime | None,
    missing_temp_pending: bool,
    safety_events: list[SafetyEvent],
) -> LightScheduleDecision:
    """Evaluate grow-light schedule and append P0/P1/P2 thermal, PPFD, power, and dark guards."""
    cfg = snapshot.config
    targets = snapshot.targets
    # P1/P0 thermal protection uses the canopy-first thermal channel (fallback to fused temp).
    thermal_temp_c = (
        snapshot.growbox.thermal_temperature_c
        if snapshot.growbox.thermal_temperature_c is not None
        else snapshot.growbox.temperature_c
    )
    light_decision = evaluate_light_schedule(
        photo.photo_win,
        LightScheduleParams(
            hours_on=photo.effective_hours_on,
            lock_light_off=targets.lock_light_off,
            canopy_temp_c=thermal_temp_c,
            min_dim_percent=cfg.min_dim_percent,
            max_dim_percent=cfg.max_light_intensity_pct,
            intensity_mode=cfg.light_intensity_mode,
            phase_default_pct=targets.default_light_intensity_pct,
            measured_ppfd_umol=snapshot.growbox.ppfd_umol,
            target_ppfd_band=targets.target_ppfd_umol,
            current_light_pct=current_light_pct,
            ppfd_target_dim_pct=snapshot.counters.ppfd_target_dim_pct,
            # Freeze closed-loop PPFD on door contact or active P3 heat-limited light dimming.
            freeze_ppfd_loop=(
                tending.tending_active
                or snapshot.growbox.contact_open
                or (
                    cfg.heat_limited_light_max_cut_pct > 0.0
                    and snapshot.counters.climate_loop.heat_limited_light_cut_pct > 0.0
                )
            ),
            sunrise_ramp_minutes=cfg.sunrise_ramp_minutes,
            sunset_ramp_minutes=cfg.sunset_ramp_minutes,
            thermal_dim_start_c=cfg.thermal_dim_start_c,
            thermal_critical_shutoff_c=cfg.thermal_critical_shutoff_c,
            thermal_shutoff_latched=snapshot.counters.thermal_shutoff_latched,
            thermal_shutoff_recovery_hysteresis_c=cfg.thermal_shutoff_recovery_hysteresis_c,
            missing_temp_light_cap_pct=cfg.missing_temp_light_cap_pct,
            suppress_missing_temp_derating=missing_temp_pending,
            inspection_dim_pct=(
                cfg.inspection_light_dim_pct if tending.inspection_active else None
            ),
            dark_period_light_leak_guard=targets.dark_period_light_leak_guard,
        ),
    )
    if light_decision.thermal_shutoff_active:
        safety_events.append(
            SafetyEvent(
                code="critical_over_temperature",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="emergency_thermal_light_shutoff",
            )
        )
    elif light_decision.thermal_dimming_active:
        safety_events.append(
            SafetyEvent(
                code="high_temperature_dimming",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="thermal_light_dimming_active",
            )
        )
    elif light_decision.missing_temp_derating_active and not is_standby_tick(
        snapshot.operating_mode, targets.phase
    ):
        safety_events.append(
            SafetyEvent(
                code="canopy_temp_sensor_missing",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="canopy_temp_sensor_missing_derating",
            )
        )
    if light_decision.ppfd_occluded:
        safety_events.append(
            SafetyEvent(
                code="ppfd_sensor_occluded",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="ppfd_sensor_zero_or_occluded_while_lit",
            )
        )

    phase_started_utc = safe_ensure_utc(snapshot.counters.phase_started_at)
    phase_just_changed = phase_started_utc is not None and (
        last_tick_utc is None or last_tick_utc < phase_started_utc
    )
    if snapshot.operating_mode is not OperatingMode.STANDBY:
        append_light_power_and_dark_guards(
            snapshot=snapshot,
            photo_win=photo.photo_win,
            light_actuators=light_actuators,
            light_decision=light_decision,
            manual_maint_active=tending.manual_maint_active,
            inspection_just_expired=tending.inspection_just_expired,
            maint_just_expired=tending.maint_just_expired,
            phase_just_changed=phase_just_changed,
            safety_events=safety_events,
        )
    return light_decision


def _build_tick_context(
    snapshot: TickSnapshot,
    *,
    growbox_id: str,
    rh_sensor_implausible: bool = False,
    temp_sensor_fault_confirmed: bool = False,
) -> TickContext:
    """Derive all immutable per-tick signals, photoperiod timings, and safety events."""
    safe_growbox = _sanitize_zone_env(snapshot.growbox)
    safe_lung = _sanitize_zone_env(snapshot.lung_room) if snapshot.lung_room is not None else None
    if safe_growbox is not snapshot.growbox or safe_lung is not snapshot.lung_room:
        snapshot = replace(snapshot, growbox=safe_growbox, lung_room=safe_lung)
    targets = snapshot.targets
    dt_snapshot = _utc_dt_snapshot(snapshot)
    now = dt_snapshot.now_utc
    last_tick_utc = dt_snapshot.counters.last_tick_utc

    raw_dt_seconds = compute_raw_dt_seconds(now, last_tick_utc)
    # Cap integration dt at 10 min so long restarts do not spike counters; keep raw_dt for
    # detecting photoperiod boundary crossings across outages.
    dt_seconds = capped_tick_dt_seconds(dt_snapshot)
    default_wakeup = now + timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS)

    photo = _resolve_photoperiod_context(
        snapshot,
        now=now,
        raw_dt_seconds=raw_dt_seconds,
        next_wakeup=default_wakeup,
    )
    grow_metrics = zone_metrics(
        snapshot,
        is_lights_on=photo.photo_win.is_lights_on,
        minutes_into_period=photo.photo_win.minutes_into_period,
    )
    lung_metrics = (
        compute_psychrometrics(
            snapshot.lung_room.temperature_c,
            snapshot.lung_room.relative_humidity_pct,
            min_dew_point_spread_c=DEFAULT_MIN_DEW_POINT_SPREAD_C,
        )
        if snapshot.lung_room is not None
        and snapshot.lung_room.temperature_c is not None
        and snapshot.lung_room.relative_humidity_pct is not None
        else None
    )

    safety_events: list[SafetyEvent] = []
    fire_shutdown_latch = _resolve_fire_shutdown_latch(snapshot, now=now, growbox_id=growbox_id)
    if fire_shutdown_latch is not None and fire_shutdown_latch.active:
        safety_events.append(
            SafetyEvent(
                code="emergency_fire_shutdown",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="emergency_fire_shutdown",
            )
        )
    burp_ids = evaluate_curing_containers(snapshot.curing_containers, safety_events)

    tending = _resolve_tending_and_inspection(
        snapshot,
        now=now,
        photo_win=photo.photo_win,
        next_light_transition_utc=photo.next_light_transition_utc,
        next_wakeup=photo.next_wakeup,
    )

    leak_detected = snapshot.growbox.leak_detected or (
        snapshot.lung_room is not None and snapshot.lung_room.leak_detected
    )
    if leak_detected:
        safety_events.append(
            SafetyEvent(
                code="water_leak_detected",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="emergency_water_leak_lockout",
            )
        )

    light_actuators = by_role(snapshot.actuators, ActuatorRole.GROW_LIGHT)
    current_light_pct = _observed_light_level_pct(light_actuators)
    missing_temp_since_utc, missing_temp_pending, next_wakeup = _resolve_missing_temp_state(
        snapshot,
        now=now,
        is_lights_on=photo.photo_win.is_lights_on,
        temp_sensor_fault_confirmed=temp_sensor_fault_confirmed,
        next_wakeup=tending.next_wakeup,
    )
    light_decision = _evaluate_light_decision_and_guards(
        snapshot,
        photo=photo,
        tending=tending,
        light_actuators=light_actuators,
        current_light_pct=current_light_pct,
        last_tick_utc=last_tick_utc,
        missing_temp_pending=missing_temp_pending,
        safety_events=safety_events,
    )

    empty_tank_actuator_ids = (
        check_empty_tank_wattage(snapshot.actuators, now, safety_events)
        if not is_standby_tick(snapshot.operating_mode, targets.phase)
        else frozenset()
    )
    if rh_sensor_implausible and not is_standby_tick(snapshot.operating_mode, targets.phase):
        safety_events.append(
            SafetyEvent(
                code="sensor_implausible",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="sensor_implausible_rh_paused",
                zone=ZoneKind.GROWBOX,
            )
        )
    return TickContext(
        snapshot=snapshot,
        growbox_id=growbox_id,
        photo_win=photo.photo_win,
        light_actuators=light_actuators,
        light_decision=light_decision,
        current_light_pct=current_light_pct,
        grow_metrics=grow_metrics,
        lung_metrics=lung_metrics,
        dt_seconds=dt_seconds,
        crossed_lights_on=photo.crossed_lights_on,
        elapsed_since_lights_on_s=photo.elapsed_since_lights_on_s,
        elapsed_into_dark_s=photo.elapsed_into_dark_s,
        last_door_open=tending.last_door_open,
        debounced_lung_window_open=tending.debounced_lung_window_open,
        tending_active=tending.tending_active,
        manual_maint_active=tending.manual_maint_active,
        manual_inspection_active=tending.manual_inspection_active,
        inspection_just_expired=tending.inspection_just_expired,
        inspection_dark_cancelled=tending.inspection_dark_cancelled,
        leak_detected=leak_detected,
        empty_tank_actuator_ids=empty_tank_actuator_ids,
        burp_ids=burp_ids,
        next_wakeup=next_wakeup,
        next_light_transition_utc=photo.next_light_transition_utc,
        safety_events=tuple(safety_events),
        updated_lights_on_shift=photo.updated_shift,
        completed_lights_on_time=photo.completed_lights_on_time,
        rh_sensor_implausible=rh_sensor_implausible,
        fire_shutdown_latch=fire_shutdown_latch,
        missing_temp_since_utc=missing_temp_since_utc,
        missing_temp_pending=missing_temp_pending,
    )


def _standby_inspection_light_spec(
    ctx: TickContext,
) -> tuple[bool, float, PriorityTier, str] | None:
    """Return ``(turn_on, level_pct, priority, reason_key)`` for Standby inspection light."""
    if ctx.manual_inspection_active:
        if ctx.leak_detected:
            return (
                False,
                0.0,
                PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                "emergency_leak_lockout",
            )
        return (
            ctx.light_decision.turn_on,
            ctx.light_decision.level_pct,
            ctx.light_decision.priority,
            ctx.light_decision.reason_key,
        )
    if ctx.inspection_dark_cancelled:
        return (
            False,
            0.0,
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
            "dark_period_light_leak_guard",
        )
    if ctx.inspection_just_expired:
        return (
            False,
            0.0,
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            "inspection_light_expired",
        )
    return None


def _evaluate_standby_tick(ctx: TickContext) -> TickResult:
    """Evaluate a Standby or Curing tick (telemetry, P0 leak lockouts, and inspection light)."""
    snapshot = ctx.snapshot
    targets = snapshot.targets
    cfg = snapshot.config
    standby_cmd_list: list[ActuatorCommand] = []
    if ctx.leak_detected:
        standby_cmd_list.extend(
            ActuatorCommand(
                actuator_id=valve.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                level_pct=0.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="emergency_leak_lockout",
            )
            for valve in by_role(snapshot.actuators, ActuatorRole.IRRIGATION_VALVE)
        )
    light_spec = _standby_inspection_light_spec(ctx)
    if ctx.light_actuators and light_spec is not None:
        turn_on, level_pct, priority, reason_key = light_spec
        standby_cmd_list.extend(
            ActuatorCommand(
                actuator_id=light.actuator_id,
                role=ActuatorRole.GROW_LIGHT,
                turn_on=turn_on,
                level_pct=level_pct,
                priority=priority,
                reason_key=reason_key,
            )
            for light in ctx.light_actuators
        )

    standby_commands = deduplicate_commands(standby_cmd_list)
    standby_insp_on = bool(ctx.light_actuators and light_spec is not None and light_spec[0])
    standby_live_light_on = (
        standby_insp_on
        or any(a.is_on for a in ctx.light_actuators)
        or (
            ctx.photo_win.is_lights_on
            and snapshot.growbox.ppfd_umol is not None
            and snapshot.growbox.ppfd_umol > 0.0
        )
    )
    standby_light_pct = (
        ctx.light_decision.level_pct
        if standby_insp_on
        else (0.0 if ctx.current_light_pct is None else ctx.current_light_pct)
    )
    standby_exhaust_on = any(a.is_on for a in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN))
    # Even in Standby, a physically running humidifier/dehumidifier invalidates passive equilibrium.
    standby_moisture_on = any(
        a.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER) and a.is_on
        for a in snapshot.actuators
    )
    updated_counters, stability_breakdown = update_counters(
        ctx,
        CounterUpdateInput(
            is_lights_on=standby_live_light_on,
            light_level_pct=standby_light_pct,
            exhaust_on=standby_exhaust_on,
            climate_loop=ClimateLoopState(
                room_to_tent_gain=snapshot.counters.climate_loop.room_to_tent_gain
            ),
            active_moisture_intervention=standby_moisture_on,
            # Suppress run-stability and unmet-demand accumulation while actuators are released.
            tending_active=True,
            ppfd_target_dim_pct=snapshot.counters.ppfd_target_dim_pct,
        ),
    )
    standby_drying_eq = (
        targets.phase is GrowthPhase.DRYING
        and updated_counters.drying_equilibrium_hours >= DEFAULT_DRYING_EQUILIBRIUM_HOURS
    )
    thermal_insp_cutoff = ctx.manual_inspection_active and ctx.light_decision.thermal_shutoff_active
    if ctx.leak_detected:
        standby_status, standby_reason, standby_prio = (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            "water_leak_detected",
            PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        )
    elif thermal_insp_cutoff:
        standby_status, standby_reason, standby_prio = (
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
            "critical_over_temperature",
            PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        )
    elif standby_insp_on:
        standby_status, standby_reason, standby_prio = (
            ControllerStatus.INSPECTION_LIGHT,
            "inspection_light_active",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        )
    else:
        standby_status, standby_reason, standby_prio = (
            ControllerStatus.STANDBY,
            "standby_monitoring",
            PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        )
    standby_result = TickResult(
        status=standby_status,
        reason_key=standby_reason,
        active_priority=standby_prio,
        commands=standby_commands,
        safety_events=tuple(ctx.safety_events),
        next_wakeup_utc=ctx.next_wakeup,
        counters=updated_counters,
        growbox_metrics=ctx.grow_metrics,
        lung_room_metrics=ctx.lung_metrics,
        lung_room_demand=standby_lung_demand(
            ctx.growbox_id,
            targets.phase,
            cfg.lung_room_max_rh_pct,
            window_open=ctx.debounced_lung_window_open,
        ),
        is_lights_on=standby_insp_on or ctx.photo_win.is_lights_on,
        next_light_transition_utc=ctx.next_light_transition_utc,
        planned_commands=standby_commands,
        drying_equilibrium_reached=standby_drying_eq,
        active_moisture_intervention=standby_moisture_on,
        curing_burp_container_ids=ctx.burp_ids,
        stability_breakdown=stability_breakdown,
        completed_lights_on_time=ctx.completed_lights_on_time,
    )
    return _finalize_tick_result(snapshot, standby_result)


def _resolve_observed_operating_state(
    ctx: TickContext,
    plan: ClimatePlanResult,
    planned_commands: tuple[ActuatorCommand, ...],
) -> tuple[bool, float, bool, bool]:
    """Return actual actuator state in Advisor mode (no dispatch) or planned state in Autopilot."""
    snapshot = ctx.snapshot
    if snapshot.operating_mode is OperatingMode.ADVISOR:
        observed_light_on = (
            any(a.is_on for a in ctx.light_actuators)
            if ctx.light_actuators
            else ctx.light_decision.turn_on
        )
        observed_light_level = (
            (0.0 if ctx.current_light_pct is None else ctx.current_light_pct)
            if ctx.light_actuators
            else ctx.light_decision.level_pct
        )
        observed_exhaust_on = any(
            a.is_on for a in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
        )
        # Advisor never dispatches commands, so rely on actual humidifier/dehumidifier state.
        observed_moisture_on = any(
            a.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER) and a.is_on
            for a in snapshot.actuators
        )
        return observed_light_on, observed_light_level, observed_exhaust_on, observed_moisture_on

    now_utc = ensure_utc(snapshot.now_utc)
    observed_exhaust_on = any(
        c.role is ActuatorRole.EXHAUST_FAN
        and c.turn_on
        and (c.level_pct is None or c.level_pct > 0.0)
        for c in planned_commands
    )
    # Count both controller-commanded and manually-held/excluded active moisture appliances.
    observed_moisture_on = plan.active_moisture_intervention or any(
        a.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER)
        and a.is_on
        and a.is_held_or_excluded_at(now_utc)
        for a in snapshot.actuators
    )
    return (
        ctx.light_decision.turn_on,
        (
            plan.effective_light_level_pct
            if plan.effective_light_level_pct is not None
            else ctx.light_decision.level_pct
        ),
        observed_exhaust_on,
        observed_moisture_on,
    )


def _evaluate_fire_shutdown_tick(ctx: TickContext) -> TickResult:
    """Evaluate a P0 emergency fire shutdown tick, commanding every active load OFF."""
    snapshot = ctx.snapshot
    targets = snapshot.targets
    cfg = snapshot.config
    # Command every electrical and air-moving load OFF at P0; never move shading covers
    # (whose adapter maps turn_on=False to cover.open_cover).
    fire_commands = deduplicate_commands(
        ActuatorCommand(
            actuator_id=act.actuator_id,
            role=act.role,
            turn_on=False,
            level_pct=0.0 if act.role in _LEVEL_OFF_ROLES else None,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_fire_shutdown",
            allow_full_off=True,
        )
        for act in snapshot.actuators
        if act.role is not ActuatorRole.SHADING_COVER
    )
    observed_light_on = any(a.is_on for a in ctx.light_actuators)
    observed_light_pct = 0.0 if ctx.current_light_pct is None else ctx.current_light_pct
    observed_exhaust_on = any(
        a.is_on for a in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
    )
    observed_moisture_on = any(
        a.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER) and a.is_on
        for a in snapshot.actuators
    )
    updated_counters, stability_breakdown = update_counters(
        ctx,
        CounterUpdateInput(
            is_lights_on=observed_light_on,
            light_level_pct=observed_light_pct,
            exhaust_on=observed_exhaust_on,
            climate_loop=ClimateLoopState(
                room_to_tent_gain=snapshot.counters.climate_loop.room_to_tent_gain
            ),
            active_moisture_intervention=observed_moisture_on,
            # Freeze climate stability and unmet-demand accumulation during emergency shutdown.
            tending_active=True,
            ppfd_target_dim_pct=snapshot.counters.ppfd_target_dim_pct,
        ),
    )
    drying_eq = (
        targets.phase is GrowthPhase.DRYING
        and updated_counters.drying_equilibrium_hours >= DEFAULT_DRYING_EQUILIBRIUM_HOURS
    )
    recommendation = (
        format_advisor_summary(
            ControllerStatus.EMERGENCY_FIRE_SHUTDOWN,
            "emergency_fire_shutdown",
            fire_commands,
        )
        if snapshot.operating_mode is OperatingMode.ADVISOR
        else None
    )
    fire_result = TickResult(
        status=ControllerStatus.EMERGENCY_FIRE_SHUTDOWN,
        reason_key="emergency_fire_shutdown",
        active_priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        commands=fire_commands,
        safety_events=tuple(ctx.safety_events),
        next_wakeup_utc=ctx.next_wakeup,
        counters=updated_counters,
        advisor_recommendation=recommendation,
        growbox_metrics=ctx.grow_metrics,
        lung_room_metrics=ctx.lung_metrics,
        lung_room_demand=fire_shutdown_lung_demand(
            ctx.growbox_id,
            snapshot.operating_mode,
            targets.phase,
            cfg.lung_room_max_rh_pct,
            window_open=ctx.debounced_lung_window_open,
        ),
        is_lights_on=ctx.photo_win.is_lights_on,
        next_light_transition_utc=ctx.next_light_transition_utc,
        planned_commands=fire_commands,
        drying_equilibrium_reached=drying_eq,
        active_moisture_intervention=observed_moisture_on,
        curing_burp_container_ids=ctx.burp_ids,
        stability_breakdown=stability_breakdown,
        completed_lights_on_time=ctx.completed_lights_on_time,
        fire_shutdown_latch=ctx.fire_shutdown_latch,
    )
    return _finalize_tick_result(snapshot, fire_result)


def evaluate_tick(
    snapshot: TickSnapshot,
    *,
    growbox_id: str = "growbox",
    rh_sensor_implausible: bool = False,
    temp_sensor_fault_confirmed: bool = False,
) -> TickResult:
    """Evaluate a complete deterministic controller tick without I/O or wall-clock calls."""
    ctx = _build_tick_context(
        snapshot,
        growbox_id=growbox_id,
        rh_sensor_implausible=rh_sensor_implausible,
        temp_sensor_fault_confirmed=temp_sensor_fault_confirmed,
    )

    # P0 Fire/Smoke/Heat shutdown outranks Standby, Curing, Advisor, thermal, and leak cutoffs.
    if ctx.fire_shutdown_active:
        return _evaluate_fire_shutdown_tick(ctx)

    # Standby / Curing mode: release actuators & track telemetry only (P0 leak still locks valves,
    # and explicit Inspection Light button still works safely with automatic turn-off on expiry).
    # Explicit MANUAL mode still runs active climate control in CURING (with lights locked off).
    if is_standby_tick(snapshot.operating_mode, snapshot.targets.phase):
        return _evaluate_standby_tick(ctx)

    plan = compute_climate_and_fan_plan(ctx)
    planned_commands = deduplicate_commands(plan.commands)
    # Skip power-fault checks in Advisor mode since planned commands are not dispatched.
    power_fault_events = (
        evaluate_actuator_power_faults(
            snapshot.actuators,
            planned_commands,
            snapshot.now_utc,
            zone=ZoneKind.GROWBOX,
        )
        if snapshot.operating_mode is not OperatingMode.ADVISOR
        else ()
    )
    all_safety_events = (*ctx.safety_events, *plan.safety_events, *power_fault_events)

    observed_light_on, observed_light_level, observed_exhaust_on, observed_moisture_on = (
        _resolve_observed_operating_state(ctx, plan, planned_commands)
    )
    is_advisor = snapshot.operating_mode is OperatingMode.ADVISOR
    prev_c = snapshot.counters
    updated_counters, stability_breakdown = update_counters(
        ctx,
        CounterUpdateInput(
            is_lights_on=observed_light_on,
            light_level_pct=observed_light_level,
            exhaust_on=observed_exhaust_on,
            # Keep closed-loop controller state frozen in Advisor mode while still tracking
            # the missing-temp debounce timestamp so prolonged outages raise P1 alerts.
            climate_loop=(
                replace(
                    prev_c.climate_loop,
                    missing_temp_since_utc=ctx.missing_temp_since_utc,
                )
                if is_advisor
                else plan.climate_loop
            ),
            new_limit_binding_seconds=plan.limit_binding_seconds,
            new_saturation_active_seconds=(
                prev_c.saturation_active_seconds if is_advisor else plan.saturation_active_seconds
            ),
            new_role_load=prev_c.role_load if is_advisor else plan.role_load,
            active_moisture_intervention=observed_moisture_on,
            tending_active=ctx.tending_active,
            ppfd_target_dim_pct=(
                prev_c.ppfd_target_dim_pct if is_advisor else ctx.light_decision.ppfd_target_dim_pct
            ),
            unmet_flags=plan.unmet_flags,
        ),
    )
    drying_eq = (
        snapshot.targets.phase is GrowthPhase.DRYING
        and updated_counters.drying_equilibrium_hours >= DEFAULT_DRYING_EQUILIBRIUM_HOURS
    )

    if is_advisor:
        recommendation: str | None = format_advisor_summary(
            plan.status, plan.headline_reason, planned_commands
        )
        # Safety invariant: Advisor still dispatches P0 shutoffs (cutoffs only, never turn-on).
        # Filter raw plan.commands before dedup so a P0 heater cutoff on a shared combo HVAC unit
        # is never masked by a P0 cooler turn-on that Advisor cannot dispatch.
        dispatched_commands = deduplicate_commands(
            c
            for c in plan.commands
            if c.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not c.turn_on
        )
        result_status = (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT
            if ctx.leak_detected
            else ControllerStatus.EMERGENCY_THERMAL_CUTOFF
            if ctx.light_decision.thermal_shutoff_active
            else ControllerStatus.ADVISOR_OBSERVING
        )
    else:
        recommendation = None
        dispatched_commands = planned_commands
        result_status = plan.status

    tick_result = TickResult(
        status=result_status,
        reason_key=plan.headline_reason,
        active_priority=plan.active_priority,
        commands=dispatched_commands,
        safety_events=all_safety_events,
        next_wakeup_utc=ctx.next_wakeup,
        counters=updated_counters,
        advisor_recommendation=recommendation,
        growbox_metrics=ctx.grow_metrics,
        lung_room_metrics=ctx.lung_metrics,
        lung_room_demand=plan.lung_demand,
        is_lights_on=ctx.photo_win.is_lights_on,
        next_light_transition_utc=ctx.next_light_transition_utc,
        planned_commands=planned_commands,
        drying_equilibrium_reached=drying_eq,
        active_moisture_intervention=observed_moisture_on,
        curing_burp_container_ids=ctx.burp_ids,
        stability_breakdown=stability_breakdown,
        climate_conflict=plan.climate_conflict,
        limited_actuators=plan.limited_actuators,
        capacity_states=plan.capacity_states,
        completed_lights_on_time=ctx.completed_lights_on_time,
    )
    return _finalize_tick_result(ctx.snapshot, tick_result)
