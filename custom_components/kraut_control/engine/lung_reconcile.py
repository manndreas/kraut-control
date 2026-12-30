"""Pure post-arbitration Lung-Room assist reconciliation for growbox ticks."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from types import MappingProxyType
from typing import Final

from .action_hints import compute_action_hints
from .arbiter import (
    ARBITER_CLIMATE_ASSIST_VENT_REASONS,
    ARBITER_REASON_BALANCED_COOL_HUMIDIFY,
    ARBITER_REASON_QUIET_HOURS_CAP,
    ARBITER_REASON_QUIET_HOURS_PAUSED,
    LungRoomArbitrationResult,
    SharedLungRoomTargets,
)
from .capacity import LungAssistCapacityInput, reconcile_lung_assist_capacity
from .counters import evaluate_limited_actuators
from .models import (
    ActuatorCommand,
    ActuatorRole,
    CapacityState,
    ClimateConflict,
    ControllerStatus,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    TickResult,
    TickSnapshot,
    VentilationBoostAxis,
    is_standby_tick,
)
from .tick_status import (
    capped_tick_dt_seconds,
    compute_climate_errors,
    resolve_result_temp_band,
)
from .weather_forecast import evaluate_heat_wave_advisory

_OUT_OF_RANGE_AXIS_META: Final[MappingProxyType[str, tuple[int, ControllerStatus, str]]] = (
    MappingProxyType(
        {
            "out_of_range_too_cold": (
                0,
                ControllerStatus.HEATING,
                "lung_room_heating_assist",
            ),
            "out_of_range_too_warm": (
                1,
                ControllerStatus.COOLING_ACTIVE,
                "lung_room_cooling_assist",
            ),
            "out_of_range_too_dry": (
                2,
                ControllerStatus.HUMIDIFYING,
                "lung_room_humidifying_assist",
            ),
            "out_of_range_too_humid": (
                3,
                ControllerStatus.DEHUMIDIFYING,
                "lung_room_dehumidifying_assist",
            ),
        }
    )
)


@dataclass(frozen=True, slots=True)
class LungRoomAssistContext:
    """Pure-engine snapshot of shared Lung-Room capabilities and runtime availability."""

    targets: SharedLungRoomTargets
    arbitration: LungRoomArbitrationResult
    paused_actuator_ids: frozenset[str] = frozenset()
    unavailable_actuator_ids: frozenset[str] = frozenset()
    excluded_actuator_ids: frozenset[str] = frozenset()


@dataclass(frozen=True, slots=True)
class _RoomAssistSignals:
    """Resolved live Lung-Room assist roles, per-axis assist flags, and active KWL commands."""

    active_roles: frozenset[ActuatorRole]
    room_vent_cmds: tuple[ActuatorCommand, ...]
    heat_assisted: bool
    cool_assisted: bool
    hum_assisted: bool
    dehum_assisted: bool
    active_vent_axis: VentilationBoostAxis | None


def _non_negative_finite(value: float) -> float:
    """Return ``value`` if finite and strictly positive, else ``0.0`` (normalizing ``-0.0``)."""
    return value if (math.isfinite(value) and value > 0.0) else 0.0


def _finite_or_none(value: float | None) -> float | None:
    """Return ``value`` when finite, otherwise ``None``."""
    return value if (value is not None and math.isfinite(value)) else None


def _vent_boost_assists_axes(
    demand: LungRoomDemand | None,
    *,
    vent_boost_assisted: bool,
    vent_balanced_assisted: bool = False,
) -> tuple[bool, bool, bool, bool]:
    """Return ``(heat, cool, hum, dehum)`` axes actively assisted by a Lung-Room KWL boost."""
    if demand is None or not (vent_boost_assisted or vent_balanced_assisted):
        return False, False, False, False
    if demand.throttle_ventilation:
        # Throttled demands only receive cooling assist when outdoor cooling feasibility
        # populated cooling_vs_humidity_share (even if min_room_ventilation_pct == 0.0%).
        share = demand.cooling_vs_humidity_share
        cool_balanced = bool(
            demand.request_cool and share is not None and math.isfinite(share) and share > 0.0
        )
        return False, cool_balanced, False, False
    if (
        demand.desired_ventilation_pct is None
        or not math.isfinite(demand.desired_ventilation_pct)
        or demand.desired_ventilation_pct <= 0.0
    ):
        return False, False, False, False
    axis = demand.ventilation_boost_axis
    if vent_balanced_assisted and not vent_boost_assisted:
        cool_ok = axis == "cool" if axis is not None else bool(demand.request_cool)
        return False, cool_ok, False, False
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
        bool(demand.request_humidify and not demand.request_cool and not demand.request_dehumidify),
        bool(demand.request_dehumidify or demand.room_mold_breach),
    )


def _mask_opposing_vent_axes(
    axes: tuple[bool, bool, bool, bool],
    active_roles: frozenset[ActuatorRole],
) -> tuple[bool, bool, bool, bool]:
    """Suppress KWL assist credit on axes contradicted by an active opposing room appliance."""
    heat, cool, hum, dehum = axes
    return (
        heat and ActuatorRole.COOLER not in active_roles,
        cool and ActuatorRole.HEATER not in active_roles,
        hum and ActuatorRole.DEHUMIDIFIER not in active_roles,
        dehum and ActuatorRole.HUMIDIFIER not in active_roles,
    )


def _resolve_active_vent_axis(
    demand: LungRoomDemand | None,
    *,
    heat_via_vent: bool,
    cool_via_vent: bool,
    hum_via_vent: bool,
    dehum_via_vent: bool,
) -> VentilationBoostAxis | None:
    """Resolve the effective climate KWL boost axis for action-hint suppression."""
    if dehum_via_vent:
        if demand is not None and (
            demand.ventilation_boost_axis == "mold" or demand.room_mold_breach
        ):
            return "mold"
        return "dehumidify"
    if cool_via_vent:
        return "cool"
    if heat_via_vent:
        return "heat"
    if hum_via_vent:
        return "humidify"
    return None


def _resolve_room_assist_signals(
    assist: LungRoomAssistContext,
    demand: LungRoomDemand | None,
) -> _RoomAssistSignals:
    """Derive active room roles, KWL commands, and per-axis assist flags from arbitration."""
    arb = assist.arbitration
    blocked_ids = assist.paused_actuator_ids | assist.unavailable_actuator_ids
    active_roles: set[ActuatorRole] = set()
    room_vent_cmds: list[ActuatorCommand] = []
    vent_boost_assisted = False
    vent_balanced_assisted = False

    if not arb.all_standby and not arb.window_open_paused:
        for cmd in arb.commands:
            if cmd.actuator_id in blocked_ids:
                continue
            if cmd.role is ActuatorRole.ROOM_VENTILATION:
                room_vent_cmds.append(cmd)
            if not cmd.turn_on:
                continue
            active_roles.add(cmd.role)
            # Only boost/balanced/capped ventilation assists climate; throttle/odor/CO2 runs do not.
            if (
                cmd.role is ActuatorRole.ROOM_VENTILATION
                and cmd.reason_key in ARBITER_CLIMATE_ASSIST_VENT_REASONS
            ):
                if cmd.reason_key == ARBITER_REASON_BALANCED_COOL_HUMIDIFY:
                    vent_balanced_assisted = True
                else:
                    vent_boost_assisted = True

    frozen_roles = frozenset(active_roles)
    heat_via_vent, cool_via_vent, hum_via_vent, dehum_via_vent = _mask_opposing_vent_axes(
        _vent_boost_assists_axes(
            demand,
            vent_boost_assisted=vent_boost_assisted,
            vent_balanced_assisted=vent_balanced_assisted,
        ),
        frozen_roles,
    )
    return _RoomAssistSignals(
        active_roles=frozen_roles,
        room_vent_cmds=tuple(room_vent_cmds),
        heat_assisted=ActuatorRole.HEATER in frozen_roles or heat_via_vent,
        cool_assisted=ActuatorRole.COOLER in frozen_roles or cool_via_vent,
        hum_assisted=ActuatorRole.HUMIDIFIER in frozen_roles or hum_via_vent,
        dehum_assisted=ActuatorRole.DEHUMIDIFIER in frozen_roles or dehum_via_vent,
        active_vent_axis=_resolve_active_vent_axis(
            demand,
            heat_via_vent=heat_via_vent,
            cool_via_vent=cool_via_vent,
            hum_via_vent=hum_via_vent,
            dehum_via_vent=dehum_via_vent,
        ),
    )


def _is_room_vent_limit_oob(
    room_vent_cmds: tuple[ActuatorCommand, ...],
    demand: LungRoomDemand | None,
) -> bool:
    """Return True when an active KWL limit constrains this growbox's climate demand."""
    if demand is None:
        return False
    for cmd in room_vent_cmds:
        lim = cmd.limit
        if lim is None or not (
            math.isfinite(lim.applied_pct) and math.isfinite(lim.unconstrained_pct)
        ):
            continue
        if lim.applied_pct > lim.unconstrained_pct:
            # Floor limit (min_room_ventilation_pct) only constrains humidification throttling.
            if demand.request_humidify and demand.throttle_ventilation:
                return True
        elif (
            lim.applied_pct < lim.unconstrained_pct
            and not demand.throttle_ventilation
            and any(_vent_boost_assists_axes(demand, vent_boost_assisted=True))
        ):
            # Ceiling limit (quiet_hours / lung_room_cap) constrains climate KWL boosts only.
            return True
    return False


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

    demand = result.lung_room_demand
    signals = _resolve_room_assist_signals(assist, demand)

    # Roll back this tick's unmet-demand increment for any axis actively assisted by the Lung Room;
    # sustained room-side shortfalls are credited directly into RoleLoadCounters below.
    prev_unmet = snapshot.counters.unmet_demand
    cur_unmet = result.counters.unmet_demand
    dt_obs = max(
        0.0,
        _non_negative_finite(cur_unmet.observed_hours)
        - _non_negative_finite(prev_unmet.observed_hours),
    )
    temp_band = resolve_result_temp_band(snapshot, result)
    errors = compute_climate_errors(
        snapshot,
        result.growbox_metrics,
        is_lights_on=result.is_lights_on,
        temp_band=temp_band,
        thermal_dimming_active=any(
            ev.code == "high_temperature_dimming" for ev in result.safety_events
        ),
        thermal_shutoff_active=result.counters.thermal_shutoff_latched,
    )

    # Reconcile Lung-Room KWL ventilation user limits into limited_actuators & counters.
    room_vent_oob = _is_room_vent_limit_oob(signals.room_vent_cmds, demand)
    dt_tick_seconds = capped_tick_dt_seconds(snapshot)
    room_limited_summaries, merged_binding_seconds = evaluate_limited_actuators(
        signals.room_vent_cmds,
        prev_binding_seconds=result.counters.limit_binding_seconds,
        out_of_band_by_role={ActuatorRole.ROOM_VENTILATION.value: room_vent_oob},
        dt_seconds=dt_tick_seconds,
        managed_roles=frozenset({ActuatorRole.ROOM_VENTILATION.value}),
    )
    base_limited = tuple(
        s for s in result.limited_actuators if s.role is not ActuatorRole.ROOM_VENTILATION
    )
    merged_limited_actuators = (*base_limited, *room_limited_summaries)
    base_capped_hours = _non_negative_finite(cur_unmet.user_capped_lung_ventilation_hours)
    if room_vent_oob and dt_obs > 0.0:
        total_capped = base_capped_hours + dt_obs
        room_vent_capped_hours = (
            round(total_capped, 4) + 0.0 if math.isfinite(total_capped) else base_capped_hours
        )
    else:
        room_vent_capped_hours = base_capped_hours

    is_tending_pause = result.status in (
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.PAUSED_MAINTENANCE,
    )
    room_vent_relevant_limited = any(s.relevant for s in room_limited_summaries)
    # Preserve room_assist:* saturation timers across Advisor, tending, and degraded-sensor ticks
    # so sensor dropouts never decay room saturation faster than tent timers.
    if (
        snapshot.operating_mode is OperatingMode.ADVISOR
        or is_tending_pause
        or result.growbox_metrics is None
    ):
        suppress_rb: frozenset[ActuatorRole] = frozenset()
        reconciled_role_load = result.counters.role_load
        reconciled_sat_sec = result.counters.saturation_active_seconds
        if (
            room_vent_relevant_limited
            and snapshot.operating_mode is not OperatingMode.ADVISOR
            and not is_tending_pause
        ):
            cap_map = dict(result.capacity_states)
            cap_map[ActuatorRole.ROOM_VENTILATION.value] = "user_limited"
            reconciled_cap_states: tuple[tuple[str, CapacityState], ...] = tuple(
                sorted(cap_map.items())
            )
        else:
            reconciled_cap_states = result.capacity_states
    else:
        lung_cap = reconcile_lung_assist_capacity(
            role_load=result.counters.role_load,
            saturation_active_seconds=result.counters.saturation_active_seconds,
            capacity_states=result.capacity_states,
            room_vent_relevant_limited=room_vent_relevant_limited,
            inp=LungAssistCapacityInput(
                heat_assisted=signals.heat_assisted,
                cool_assisted=signals.cool_assisted,
                hum_assisted=signals.hum_assisted,
                dehum_assisted=signals.dehum_assisted,
                active_roles=signals.active_roles,
                req_heat=bool(demand and demand.request_heat),
                req_cool=bool(demand and demand.request_cool),
                req_hum=bool(demand and demand.request_humidify),
                req_dehum=bool(demand and demand.request_dehumidify),
                temp_err=errors.temp_err,
                rh_excess=errors.rh_excess,
                rh_deficit=errors.rh_deficit,
                vpd_err=errors.vpd_err,
                vpd_control_active=errors.vpd_active,
                room_vent_oob=room_vent_oob,
                climate_conflict=result.climate_conflict,
                dt_seconds=dt_tick_seconds,
                dt_obs_hours=dt_obs,
            ),
        )
        suppress_rb = lung_cap.suppress_unmet_rollback_roles
        reconciled_role_load = lung_cap.role_load
        reconciled_sat_sec = lung_cap.saturation_active_seconds
        reconciled_cap_states = lung_cap.capacity_states

    new_unmet = replace(
        cur_unmet,
        unmet_dehumidify_hours=(
            _non_negative_finite(prev_unmet.unmet_dehumidify_hours)
            if (signals.dehum_assisted and ActuatorRole.DEHUMIDIFIER not in suppress_rb)
            else cur_unmet.unmet_dehumidify_hours
        ),
        unmet_humidify_hours=(
            _non_negative_finite(prev_unmet.unmet_humidify_hours)
            if (signals.hum_assisted and ActuatorRole.HUMIDIFIER not in suppress_rb)
            else cur_unmet.unmet_humidify_hours
        ),
        unmet_heating_hours=(
            _non_negative_finite(prev_unmet.unmet_heating_hours)
            if (signals.heat_assisted and ActuatorRole.HEATER not in suppress_rb)
            else cur_unmet.unmet_heating_hours
        ),
        unmet_cooling_hours=(
            _non_negative_finite(prev_unmet.unmet_cooling_hours)
            if (signals.cool_assisted and ActuatorRole.COOLER not in suppress_rb)
            else cur_unmet.unmet_cooling_hours
        ),
        user_capped_lung_ventilation_hours=room_vent_capped_hours,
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

    new_status, new_reason, new_conflict = _reconcile_headline_status(
        result,
        snapshot=snapshot,
        assist=assist,
        signals=signals,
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
    effective_lung_cooler = (
        assist.targets.cooler_id is not None
        and assist.targets.cooler_id not in assist.excluded_actuator_ids
        and assist.targets.cooler_id not in assist.unavailable_actuator_ids
    )
    advisory_snapshot = (
        snapshot
        if snapshot.lung_room_has_cooler is effective_lung_cooler
        else replace(snapshot, lung_room_has_cooler=effective_lung_cooler)
    )
    advisory = evaluate_heat_wave_advisory(advisory_snapshot, reconciled)
    reconciled = replace(reconciled, heat_wave_advisory=advisory)
    # Re-evaluate action hints idempotently from snapshot.counters so live Lung-Room assist
    # immediately suppresses manual window hints when room conditioning is handling the load.
    hints, hinted_counters = compute_action_hints(
        advisory_snapshot,
        reconciled,
        room_assist_active_roles=signals.active_roles,
        room_vent_boost_axis=signals.active_vent_axis,
    )
    if (
        new_status is result.status
        and new_reason == result.reason_key
        and hinted_counters == result.counters
        and new_conflict == result.climate_conflict
        and merged_limited_actuators == result.limited_actuators
        and reconciled_cap_states == result.capacity_states
        and advisory == result.heat_wave_advisory
        and hints == result.action_hints
    ):
        return result
    return replace(reconciled, action_hints=hints, counters=hinted_counters)


def _reconcile_headline_status(
    result: TickResult,
    *,
    snapshot: TickSnapshot,
    assist: LungRoomAssistContext,
    signals: _RoomAssistSignals,
) -> tuple[ControllerStatus, str, ClimateConflict | None]:
    """Reconcile OUT_OF_RANGE headline status & reason against live Lung-Room arbitration."""
    if result.status is not ControllerStatus.OUT_OF_RANGE:
        return result.status, result.reason_key, result.climate_conflict
    meta = _OUT_OF_RANGE_AXIS_META.get(result.reason_key)
    if meta is None:
        return result.status, result.reason_key, result.climate_conflict

    axis_idx, assist_status, assist_reason = meta
    assisted_flags = (
        signals.heat_assisted,
        signals.cool_assisted,
        signals.hum_assisted,
        signals.dehum_assisted,
    )
    if assisted_flags[axis_idx]:
        return assist_status, assist_reason, result.climate_conflict

    demand = result.lung_room_demand
    if _is_sibling_lung_room_preemption(
        original_reason=result.reason_key,
        demand=demand,
        assist=assist,
    ):
        return (
            result.status,
            "out_of_range_lung_room_sibling_priority",
            "shared_lung_room_priority",
        )

    target_ids = (
        assist.targets.heater_id,
        assist.targets.cooler_id,
        assist.targets.humidifier_id,
        assist.targets.dehumidifier_id,
    )
    target_id = target_ids[axis_idx]
    new_reason = result.reason_key
    if target_id is not None:
        new_reason = _resolve_lung_room_unassisted_reason(
            original_reason=result.reason_key,
            target_id=target_id,
            result=result,
            snapshot=snapshot,
            assist=assist,
        )
    if new_reason == result.reason_key:
        new_reason = _resolve_blocked_vent_unassisted_reason(
            original_reason=result.reason_key,
            axis_idx=axis_idx,
            demand=demand,
            assist=assist,
            active_roles=signals.active_roles,
        )
    return result.status, new_reason, result.climate_conflict


def _resolve_blocked_vent_unassisted_reason(
    *,
    original_reason: str,
    axis_idx: int,
    demand: LungRoomDemand | None,
    assist: LungRoomAssistContext,
    active_roles: frozenset[ActuatorRole],
) -> str:
    """Explain when a Lung-Room KWL boost would have assisted this axis but was blocked/capped."""
    arb = assist.arbitration
    if demand is None or arb.all_standby or arb.window_open_paused:
        return original_reason
    for cmd in arb.commands:
        if (
            cmd.role is not ActuatorRole.ROOM_VENTILATION
            or cmd.reason_key not in ARBITER_CLIMATE_ASSIST_VENT_REASONS
        ):
            continue
        is_balanced = cmd.reason_key == ARBITER_REASON_BALANCED_COOL_HUMIDIFY
        axes = _mask_opposing_vent_axes(
            _vent_boost_assists_axes(
                demand,
                vent_boost_assisted=not is_balanced,
                vent_balanced_assisted=is_balanced,
            ),
            active_roles,
        )
        if not axes[axis_idx]:
            continue
        if cmd.actuator_id in assist.paused_actuator_ids:
            return "out_of_range_lung_room_actuator_paused"
        if cmd.actuator_id in assist.unavailable_actuator_ids:
            return "out_of_range_lung_room_actuator_unavailable"
        if not cmd.turn_on and cmd.reason_key == ARBITER_REASON_QUIET_HOURS_CAP:
            return "out_of_range_lung_room_quiet_hours"
    return original_reason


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
        c.actuator_id == target_id and c.reason_key == ARBITER_REASON_QUIET_HOURS_PAUSED
        for c in arb.commands
    ):
        return "out_of_range_lung_room_quiet_hours"
    lm = result.lung_room_metrics
    room_temp_c = _finite_or_none(
        lm.air_temp_c
        if lm is not None
        else (snapshot.lung_room.temperature_c if snapshot.lung_room is not None else None)
    )
    room_rh_pct = _finite_or_none(
        lm.relative_humidity_pct
        if lm is not None
        else (snapshot.lung_room.relative_humidity_pct if snapshot.lung_room is not None else None)
    )
    cfg = snapshot.config
    if room_temp_c is not None and (
        (
            original_reason == "out_of_range_too_cold"
            and math.isfinite(cfg.lung_room_max_temp_c)
            and room_temp_c >= cfg.lung_room_max_temp_c
        )
        or (
            original_reason == "out_of_range_too_warm"
            and math.isfinite(cfg.lung_room_min_temp_c)
            and room_temp_c <= cfg.lung_room_min_temp_c
        )
    ):
        return "out_of_range_lung_room_temp_limit"
    if (
        room_rh_pct is not None
        and original_reason == "out_of_range_too_dry"
        and math.isfinite(cfg.lung_room_max_rh_pct)
        and room_rh_pct >= cfg.lung_room_max_rh_pct
    ):
        return "out_of_range_lung_room_humidity_limit"
    return original_reason
