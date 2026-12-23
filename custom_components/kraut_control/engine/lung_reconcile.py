"""Pure post-arbitration Lung-Room assist reconciliation for growbox ticks."""

from __future__ import annotations

from dataclasses import dataclass, replace

from .action_hints import compute_action_hints
from .arbiter import LungRoomArbitrationResult, SharedLungRoomTargets
from .capacity import LungAssistCapacityInput, reconcile_lung_assist_capacity
from .counters import evaluate_limited_actuators
from .models import (
    ActuatorRole,
    ClimateConflict,
    ControllerStatus,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    TickResult,
    TickSnapshot,
    UnmetDemandCounters,
    is_standby_tick,
    is_vpd_control_active,
)
from .photoperiod import evaluate_effective_photoperiod
from .tick_status import (
    compute_raw_dt_seconds,
    resolve_transition_temp_band,
)


@dataclass(frozen=True, slots=True)
class LungRoomAssistContext:
    """Pure-engine snapshot of shared Lung-Room capabilities and runtime availability."""

    targets: SharedLungRoomTargets
    arbitration: LungRoomArbitrationResult
    paused_actuator_ids: frozenset[str] = frozenset()
    unavailable_actuator_ids: frozenset[str] = frozenset()


def _vent_boost_assists_axes(
    demand: LungRoomDemand | None,
    *,
    vent_boost_assisted: bool,
    vent_requested_boost: bool,
) -> tuple[bool, bool, bool, bool]:
    """Return ``(heat, cool, hum, dehum)`` axes actively assisted by a Lung-Room KWL boost."""
    if not (vent_boost_assisted and vent_requested_boost and demand is not None):
        return False, False, False, False
    axis = demand.ventilation_boost_axis
    if axis is not None:
        # CO2-only boosts must never credit thermal or moisture assist on unmet-demand counters.
        return (
            axis == "heat",
            axis == "cool",
            axis == "humidify",
            axis in ("dehumidify", "mold"),
        )
    return (
        bool(
            demand.request_heat
            and not demand.request_dehumidify
            and not demand.cold_outdoor_unrecovered
        ),
        bool(demand.request_cool),
        bool(
            demand.request_humidify
            and not demand.throttle_ventilation
            and not demand.request_cool
            and not demand.request_dehumidify
        ),
        bool(demand.request_dehumidify),
    )


def reconcile_lung_room_assist(
    result: TickResult,
    *,
    snapshot: TickSnapshot,
    assist: LungRoomAssistContext,
) -> TickResult:
    """Reconcile growbox headline status & unmet demand against live Lung-Room arbitration.

    Pure, clock-free engine step executed after domain-level Lung-Room arbitration so that
    a growbox assisted by its linked Lung Room reports honest active status (e.g.
    ``HEATING`` / ``lung_room_heating_assist``) instead of ``OUT_OF_RANGE`` ("no active
    heater") and does not falsely accumulate ``unmet_demand`` hours.
    """
    if is_standby_tick(snapshot.operating_mode, snapshot.targets.phase):
        return result

    arb = assist.arbitration
    blocked_ids = assist.paused_actuator_ids | assist.unavailable_actuator_ids
    active_roles: set[ActuatorRole] = set()
    vent_boost_assisted = False
    if not arb.all_standby and not arb.window_open_paused:
        for cmd in arb.commands:
            if cmd.turn_on and cmd.actuator_id not in blocked_ids:
                active_roles.add(cmd.role)
                # Only boost/balanced/capped ventilation assists climate; throttle/odor runs do not
                # (coupled with arbiter.py reason_key values).
                if cmd.role is ActuatorRole.ROOM_VENTILATION and cmd.reason_key in (
                    "arbiter_room_ventilation_boost",
                    "arbiter_balanced_cool_humidify",
                    "arbiter_quiet_hours_cap",
                ):
                    vent_boost_assisted = True

    demand = result.lung_room_demand
    vent_requested_boost = (
        demand is not None
        and (not demand.throttle_ventilation or demand.cooling_vs_humidity_share is not None)
        and demand.desired_ventilation_pct is not None
        and demand.desired_ventilation_pct > 0.0
    )
    heat_via_vent, cool_via_vent, hum_via_vent, dehum_via_vent = _vent_boost_assists_axes(
        demand,
        vent_boost_assisted=vent_boost_assisted,
        vent_requested_boost=vent_requested_boost,
    )
    heat_assisted = ActuatorRole.HEATER in active_roles or heat_via_vent
    cool_assisted = ActuatorRole.COOLER in active_roles or cool_via_vent
    hum_assisted = ActuatorRole.HUMIDIFIER in active_roles or hum_via_vent
    dehum_assisted = ActuatorRole.DEHUMIDIFIER in active_roles or dehum_via_vent

    # Roll back this tick's unmet-demand increment for any axis actively assisted by the Lung Room;
    # sustained room-side shortfalls are credited directly into RoleLoadCounters below.
    prev_unmet = snapshot.counters.unmet_demand
    cur_unmet = result.counters.unmet_demand
    dt_obs = max(0.0, cur_unmet.observed_hours - prev_unmet.observed_hours)
    gm = result.growbox_metrics
    targets = snapshot.targets
    cfg = snapshot.config
    base_lights_on = result.completed_lights_on_time or cfg.lights_on_time
    photo_win, _, _, effective_hours_on = evaluate_effective_photoperiod(
        local_time=snapshot.local_time,
        base_lights_on_time=base_lights_on,
        shift=result.counters.lights_on_shift,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
        local_dt=snapshot.local_dt,
        now_utc=snapshot.now_utc,
    )
    temp_band = (
        resolve_transition_temp_band(
            targets,
            is_lights_on=photo_win.is_lights_on,
            minutes_into_period=photo_win.minutes_into_period,
            effective_hours_on=effective_hours_on,
        )
        if photo_win.is_lights_on == result.is_lights_on
        else (targets.day_temp_c if result.is_lights_on else targets.night_temp_c)
    )
    vpd_active = is_vpd_control_active(
        is_lights_on=result.is_lights_on,
        phase=targets.phase,
        target_vpd=targets.target_leaf_vpd_kpa,
        vpd_control_24h=targets.vpd_control_24h,
    )

    # Reconcile Lung-Room KWL ventilation user limits into limited_actuators & counters.
    room_vent_cmds = (
        tuple(
            cmd
            for cmd in arb.commands
            if cmd.role is ActuatorRole.ROOM_VENTILATION and cmd.actuator_id not in blocked_ids
        )
        if not arb.all_standby and not arb.window_open_paused
        else ()
    )
    room_vent_limited = any(cmd.limit is not None for cmd in room_vent_cmds)
    room_vent_oob = room_vent_limited and (
        demand is not None
        and (
            demand.request_cool
            or demand.request_dehumidify
            or demand.request_heat
            or demand.request_humidify
            or demand.room_mold_breach
        )
    )
    dt_tick_seconds = min(
        600.0, compute_raw_dt_seconds(snapshot.now_utc, snapshot.counters.last_tick_utc)
    )
    room_limited_summaries, merged_binding_seconds = evaluate_limited_actuators(
        room_vent_cmds,
        prev_binding_seconds=result.counters.limit_binding_seconds,
        out_of_band_by_role={ActuatorRole.ROOM_VENTILATION.value: room_vent_oob},
        dt_seconds=dt_tick_seconds,
        managed_roles=frozenset({ActuatorRole.ROOM_VENTILATION.value}),
    )
    merged_limited_actuators = (*result.limited_actuators, *room_limited_summaries)
    room_vent_capped_hours = (
        round(cur_unmet.user_capped_lung_ventilation_hours + dt_obs, 4)
        if (room_vent_oob and dt_obs > 0.0)
        else cur_unmet.user_capped_lung_ventilation_hours
    )

    # Keep P1 thermal and mold ceiling overshoots visible when P3 axis targeting is off.
    if gm is None:
        temp_err = 0.0
        rh_excess = 0.0
    else:
        cfg = snapshot.config
        high_temp_override = (
            gm.air_temp_c > cfg.thermal_dim_start_c
            and cfg.thermal_critical_shutoff_c > cfg.thermal_dim_start_c
        )
        temp_err = (
            temp_band.signed_error(gm.air_temp_c)
            if targets.control_temperature
            else (max(0.0, gm.air_temp_c - cfg.thermal_dim_start_c) if high_temp_override else 0.0)
        )
        rh_excess = (
            max(0.0, gm.relative_humidity_pct - targets.target_rh_pct.high)
            if targets.control_rh
            else max(0.0, gm.relative_humidity_pct - targets.effective_max_rh_pct)
        )
    rh_deficit = (
        max(0.0, targets.target_rh_pct.low - gm.relative_humidity_pct)
        if (gm is not None and targets.control_rh)
        else 0.0
    )
    vpd_err = (
        targets.target_leaf_vpd_kpa.signed_error(gm.leaf_vpd_kpa)
        if (gm is not None and vpd_active and targets.target_leaf_vpd_kpa is not None)
        else 0.0
    )
    skip_capacity = snapshot.operating_mode is OperatingMode.ADVISOR or result.status in (
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.PAUSED_MAINTENANCE,
    )
    if skip_capacity:
        suppress_cool_rb = False
        suppress_heat_rb = False
        suppress_dehum_rb = False
        suppress_hum_rb = False
        reconciled_role_load = result.counters.role_load
        reconciled_sat_sec = result.counters.saturation_active_seconds
        reconciled_cap_states = result.capacity_states
    else:
        lung_cap = reconcile_lung_assist_capacity(
            role_load=result.counters.role_load,
            saturation_active_seconds=result.counters.saturation_active_seconds,
            capacity_states=result.capacity_states,
            room_vent_relevant_limited=any(s.relevant for s in room_limited_summaries),
            inp=LungAssistCapacityInput(
                heat_assisted=heat_assisted,
                cool_assisted=cool_assisted,
                hum_assisted=hum_assisted,
                dehum_assisted=dehum_assisted,
                active_roles=frozenset(active_roles),
                req_heat=bool(demand and demand.request_heat),
                req_cool=bool(demand and demand.request_cool),
                req_hum=bool(demand and demand.request_humidify),
                req_dehum=bool(demand and demand.request_dehumidify),
                temp_err=temp_err,
                rh_excess=rh_excess,
                rh_deficit=rh_deficit,
                vpd_err=vpd_err,
                vpd_control_active=vpd_active,
                room_vent_oob=room_vent_oob,
                climate_conflict=result.climate_conflict,
                dt_seconds=dt_tick_seconds,
                dt_obs_hours=dt_obs,
            ),
        )
        suppress_cool_rb = lung_cap.suppress_unmet_cool_rollback
        suppress_heat_rb = lung_cap.suppress_unmet_heat_rollback
        suppress_dehum_rb = lung_cap.suppress_unmet_dehum_rollback
        suppress_hum_rb = lung_cap.suppress_unmet_hum_rollback
        reconciled_role_load = lung_cap.role_load
        reconciled_sat_sec = lung_cap.saturation_active_seconds
        reconciled_cap_states = lung_cap.capacity_states

    new_unmet = UnmetDemandCounters(
        observed_hours=cur_unmet.observed_hours,
        unmet_dehumidify_hours=(
            prev_unmet.unmet_dehumidify_hours
            if (dehum_assisted and not suppress_dehum_rb)
            else cur_unmet.unmet_dehumidify_hours
        ),
        unmet_humidify_hours=(
            prev_unmet.unmet_humidify_hours
            if (hum_assisted and not suppress_hum_rb)
            else cur_unmet.unmet_humidify_hours
        ),
        unmet_heating_hours=(
            prev_unmet.unmet_heating_hours
            if (heat_assisted and not suppress_heat_rb)
            else cur_unmet.unmet_heating_hours
        ),
        unmet_cooling_hours=(
            prev_unmet.unmet_cooling_hours
            if (cool_assisted and not suppress_cool_rb)
            else cur_unmet.unmet_cooling_hours
        ),
        heat_humidity_conflict_hours=cur_unmet.heat_humidity_conflict_hours,
        user_capped_exhaust_hours=cur_unmet.user_capped_exhaust_hours,
        user_capped_circulation_hours=cur_unmet.user_capped_circulation_hours,
        user_capped_light_hours=cur_unmet.user_capped_light_hours,
        user_capped_lung_ventilation_hours=room_vent_capped_hours,
        stratification_hours=cur_unmet.stratification_hours,
    )
    new_counters = (
        replace(
            result.counters,
            unmet_demand=new_unmet,
            limit_binding_seconds=merged_binding_seconds,
            saturation_active_seconds=reconciled_sat_sec,
            role_load=reconciled_role_load,
        )
        if (
            new_unmet != cur_unmet
            or merged_binding_seconds != result.counters.limit_binding_seconds
            or reconciled_sat_sec != result.counters.saturation_active_seconds
            or reconciled_role_load != result.counters.role_load
        )
        else result.counters
    )

    new_status = result.status
    new_reason = result.reason_key
    new_conflict: ClimateConflict | None = result.climate_conflict

    axis_map: dict[str, tuple[str | None, ControllerStatus, str, bool]] = {
        "out_of_range_too_cold": (
            assist.targets.heater_id,
            ControllerStatus.HEATING,
            "lung_room_heating_assist",
            heat_assisted,
        ),
        "out_of_range_too_warm": (
            assist.targets.cooler_id,
            ControllerStatus.COOLING_ACTIVE,
            "lung_room_cooling_assist",
            cool_assisted,
        ),
        "out_of_range_too_dry": (
            assist.targets.humidifier_id,
            ControllerStatus.HUMIDIFYING,
            "lung_room_humidifying_assist",
            hum_assisted,
        ),
        "out_of_range_too_humid": (
            assist.targets.dehumidifier_id,
            ControllerStatus.DEHUMIDIFYING,
            "lung_room_dehumidifying_assist",
            dehum_assisted,
        ),
    }

    if result.status is ControllerStatus.OUT_OF_RANGE and result.reason_key in axis_map:
        target_id, assist_status, assist_reason, is_assisted = axis_map[result.reason_key]
        if is_assisted:
            new_status = assist_status
            new_reason = assist_reason
        elif _is_sibling_lung_room_preemption(
            original_reason=result.reason_key,
            demand=demand,
            assist=assist,
        ):
            new_reason = "out_of_range_lung_room_sibling_priority"
            new_conflict = "shared_lung_room_priority"
        elif target_id is not None:
            new_reason = _resolve_lung_room_unassisted_reason(
                original_reason=result.reason_key,
                target_id=target_id,
                result=result,
                snapshot=snapshot,
                assist=assist,
            )

    reconciled = replace(
        result,
        status=new_status,
        reason_key=new_reason,
        counters=new_counters,
        climate_conflict=new_conflict,
        limited_actuators=merged_limited_actuators,
        capacity_states=reconciled_cap_states,
    )
    active_vent_axis = (
        demand.ventilation_boost_axis
        if (vent_boost_assisted and vent_requested_boost and demand is not None)
        else None
    )
    # Re-evaluate action hints idempotently from snapshot.counters so live Lung-Room assist
    # immediately suppresses manual window hints when room conditioning is handling the load.
    hints, hinted_counters = compute_action_hints(
        snapshot,
        reconciled,
        room_assist_active_roles=frozenset(active_roles),
        room_vent_boost_axis=active_vent_axis,
    )
    if (
        new_status is result.status
        and new_reason == result.reason_key
        and hinted_counters == result.counters
        and new_conflict == result.climate_conflict
        and merged_limited_actuators == result.limited_actuators
        and reconciled_cap_states == result.capacity_states
        and hints == result.action_hints
    ):
        return result
    return replace(reconciled, action_hints=hints, counters=hinted_counters)


def _is_sibling_lung_room_preemption(
    *,
    original_reason: str,
    demand: LungRoomDemand | None,
    assist: LungRoomAssistContext,
) -> bool:
    """Return True when a different growbox's higher-priority demand preempts this tent."""
    arb = assist.arbitration
    if demand is None or arb.all_standby or arb.window_open_paused:
        return False

    def _other_winner(axis_winner_id: str | None) -> bool:
        winner = axis_winner_id if axis_winner_id is not None else arb.winning_growbox_id
        return winner is not None and winner != demand.growbox_id

    # Room-wide MOLD_GUARD reports the dedicated mold_guard explanation on dry tents;
    # sibling preemption highlights multi-tent contention on the specific opposing axis.
    if original_reason == "out_of_range_too_dry":
        if arb.status is LungRoomStatus.MOLD_GUARD:
            return False
        return (
            (
                arb.status is LungRoomStatus.DEHUMIDIFYING
                or any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in arb.commands)
            )
            and _other_winner(arb.moisture_winner_id)
        ) or (
            arb.status is LungRoomStatus.VENTILATION_BOOST
            and _other_winner(arb.ventilation_winner_id)
        )
    if original_reason == "out_of_range_too_humid":
        return (
            arb.status is LungRoomStatus.HUMIDIFYING
            or any(c.role is ActuatorRole.HUMIDIFIER and c.turn_on for c in arb.commands)
        ) and _other_winner(arb.moisture_winner_id)
    if original_reason == "out_of_range_too_warm":
        return (
            arb.status is LungRoomStatus.HEATING
            or any(c.role is ActuatorRole.HEATER and c.turn_on for c in arb.commands)
        ) and _other_winner(arb.thermal_winner_id)
    return original_reason == "out_of_range_too_cold" and (
        (
            (
                arb.status is LungRoomStatus.COOLING
                or any(c.role is ActuatorRole.COOLER and c.turn_on for c in arb.commands)
            )
            and _other_winner(arb.thermal_winner_id)
        )
        or (
            arb.status is LungRoomStatus.VENTILATION_BOOST
            and _other_winner(arb.ventilation_winner_id)
        )
    )


def _resolve_lung_room_unassisted_reason(
    *,
    original_reason: str,
    target_id: str,
    result: TickResult,
    snapshot: TickSnapshot,
    assist: LungRoomAssistContext,
) -> str:
    """Explain why a configured Lung-Room actuator is currently unable to assist the tent."""
    if target_id in assist.paused_actuator_ids:
        return "out_of_range_lung_room_actuator_paused"
    if target_id in assist.unavailable_actuator_ids:
        return "out_of_range_lung_room_actuator_unavailable"
    arb = assist.arbitration
    if original_reason == "out_of_range_too_dry" and arb.status in (
        LungRoomStatus.MOLD_GUARD,
        LungRoomStatus.DEHUMIDIFYING,
    ):
        return "out_of_range_lung_room_mold_guard"
    if any(
        c.actuator_id == target_id and c.reason_key == "arbiter_quiet_hours_paused"
        for c in arb.commands
    ):
        return "out_of_range_lung_room_quiet_hours"
    lm = result.lung_room_metrics
    room_temp_c = (
        lm.air_temp_c
        if lm is not None
        else (snapshot.lung_room.temperature_c if snapshot.lung_room is not None else None)
    )
    cfg = snapshot.config
    if room_temp_c is not None:
        if (
            original_reason == "out_of_range_too_cold" and room_temp_c >= cfg.lung_room_max_temp_c
        ) or (
            original_reason == "out_of_range_too_warm" and room_temp_c <= cfg.lung_room_min_temp_c
        ):
            return "out_of_range_lung_room_temp_limit"
    if (
        lm is not None
        and original_reason == "out_of_range_too_dry"
        and lm.relative_humidity_pct >= cfg.lung_room_max_rh_pct
    ):
        return "out_of_range_lung_room_humidity_limit"
    return original_reason
