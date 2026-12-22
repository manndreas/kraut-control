"""Pure per-role actuator capacity, saturation, and oversizing diagnostics."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Final

from ..const import (
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_OVERSIZING_EXHAUST_MIN_LIT_HOURS,
    DEFAULT_OVERSIZING_EXHAUST_MIN_RATIO,
    DEFAULT_OVERSIZING_IDLE_OVERSHOOT_PCT,
    DEFAULT_OVERSIZING_MIN_CYCLES_PER_HOUR,
    DEFAULT_OVERSIZING_MIN_GUARD_HITS,
    DEFAULT_OVERSIZING_WARMUP_HOURS,
)
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    CapacityState,
    ClimateConflict,
    LimitedActuatorSummary,
    PersistentCounters,
    RoleLoadCounters,
)
from .timers import (
    CLIMATE_RH_EXCESS_TRIGGER_PCT,
    CLIMATE_TEMP_ERR_TRIGGER_C,
    CLIMATE_VPD_ERR_DRY_TRIGGER_KPA,
    advance_hysteresis_timer,
)

_SECONDS_PER_HOUR: Final = 3600.0
_ROOM_ASSIST_TEMP_ERR_C: Final = 0.5
_EXHAUST_TEMP_ERR_C: Final = 0.5
_MIN_CYCLES_DEMAND_HOURS: Final = 2.0

_BINARY_APPLIANCE_ROLES: Final[tuple[ActuatorRole, ...]] = (
    ActuatorRole.DEHUMIDIFIER,
    ActuatorRole.HUMIDIFIER,
    ActuatorRole.HEATER,
    ActuatorRole.COOLER,
)
_BINARY_APPLIANCE_ROLE_KEYS: Final[frozenset[str]] = frozenset(
    r.value for r in _BINARY_APPLIANCE_ROLES
)
LUNG_ROOM_ROLE_LOAD_PREFIX: Final = "lung_room:"


def lung_room_role_load_key(role: ActuatorRole) -> str:
    """Return the dedicated Lung-Room key for ``role_load`` and ``capacity_states``."""
    return f"{LUNG_ROOM_ROLE_LOAD_PREFIX}{role.value}"


@dataclass(frozen=True, slots=True)
class CapacityTickSignals:
    """Pure per-tick inputs for generalized actuator capacity & oversizing diagnostics."""

    commands: tuple[ActuatorCommand, ...]
    actuators: tuple[ActuatorStateSnapshot, ...]
    limited_actuators: tuple[LimitedActuatorSummary, ...]
    climate_conflict: ClimateConflict | None
    has_grow_metrics: bool
    is_lights_on: bool
    need_cooling: bool
    need_heating: bool
    need_drying: bool
    need_humidifying: bool
    temp_err: float
    vpd_err: float
    vpd_control_active: bool
    rh_excess: float
    rh_deficit: float
    can_vent_cool: bool
    can_vent_dry: bool
    exhaust_fan_saturated: bool
    exhaust_at_min_in_band: bool
    exhaust_above_baseline: bool
    exhaust_user_capped: bool
    circ_user_capped: bool
    light_user_capped: bool
    light_ppfd_saturated: bool
    light_thermal_dimming: bool
    tending_active: bool
    dt_seconds: float


@dataclass(frozen=True, slots=True)
class CapacityTickOutcome:
    """Updated per-role load counters, saturation timers, and live capacity states."""

    role_load: tuple[tuple[str, RoleLoadCounters], ...]
    saturation_active_seconds: tuple[tuple[str, float], ...]
    capacity_states: tuple[tuple[str, CapacityState], ...]


@dataclass(frozen=True, slots=True)
class LungAssistCapacityInput:
    """Inputs for reconciling Lung-Room assist saturation and residual shortfalls."""

    heat_assisted: bool
    cool_assisted: bool
    hum_assisted: bool
    dehum_assisted: bool
    active_roles: frozenset[ActuatorRole]
    req_heat: bool
    req_cool: bool
    req_hum: bool
    req_dehum: bool
    temp_err: float
    rh_excess: float
    rh_deficit: float
    vpd_err: float
    vpd_control_active: bool
    room_vent_oob: bool
    climate_conflict: ClimateConflict | None
    dt_seconds: float
    dt_obs_hours: float


@dataclass(frozen=True, slots=True)
class LungAssistCapacityOutcome:
    """Post-arbitration capacity state and unmet-rollback flags for Lung-Room assist."""

    role_load: tuple[tuple[str, RoleLoadCounters], ...]
    saturation_active_seconds: tuple[tuple[str, float], ...]
    capacity_states: tuple[tuple[str, CapacityState], ...]
    suppress_unmet_cool_rollback: bool = False
    suppress_unmet_heat_rollback: bool = False
    suppress_unmet_dehum_rollback: bool = False
    suppress_unmet_hum_rollback: bool = False


def is_appliance_oversized(rl: RoleLoadCounters, *, observed_hours: float) -> bool:
    """Return True when an appliance shows 7-day short-cycling or repeated band overshoot."""
    if observed_hours < DEFAULT_OVERSIZING_WARMUP_HOURS:
        return False
    short_cycling = (
        rl.demand_hours >= _MIN_CYCLES_DEMAND_HOURS
        and (rl.cycles / rl.demand_hours) >= DEFAULT_OVERSIZING_MIN_CYCLES_PER_HOUR
        and rl.cycle_guard_hits >= DEFAULT_OVERSIZING_MIN_GUARD_HITS
    )
    overshoot_pct = (rl.idle_overshoot_hours / observed_hours) * 100.0
    return short_cycling or overshoot_pct >= DEFAULT_OVERSIZING_IDLE_OVERSHOOT_PCT


def is_exhaust_oversized(
    rl: RoleLoadCounters,
    *,
    observed_hours: float,
    unmet_cool_pct: float = 0.0,
    unmet_dehum_pct: float = 0.0,
) -> bool:
    """Return True when exhaust sits pinned at min_exhaust >= 90% of lit hours over 7+ days."""
    if (
        observed_hours < DEFAULT_OVERSIZING_WARMUP_HOURS
        or rl.lights_on_hours < DEFAULT_OVERSIZING_EXHAUST_MIN_LIT_HOURS
    ):
        return False
    sat_pct = (rl.saturated_hours / observed_hours) * 100.0
    if sat_pct >= 2.0 or unmet_cool_pct >= 5.0 or unmet_dehum_pct >= 5.0:
        return False
    return (rl.lights_on_min_hours / rl.lights_on_hours) >= DEFAULT_OVERSIZING_EXHAUST_MIN_RATIO


def _advance_saturation_timer(
    prev_sec: float,
    *,
    active: bool,
    dt_seconds: float,
    threshold_seconds: float = DEFAULT_APPLIANCE_SATURATION_SECONDS,
) -> tuple[float, bool]:
    """Advance continuous saturation timer with 2x decay hysteresis to prevent band-edge flicker."""
    next_sec, reached = advance_hysteresis_timer(
        prev_sec,
        active=active,
        dt_seconds=dt_seconds,
        threshold_seconds=threshold_seconds,
        decay_rate=2.0,
        cap_seconds=threshold_seconds,
    )
    return next_sec, active and reached


def _appliance_error_persists(
    role: ActuatorRole,
    *,
    temp_err: float,
    rh_excess: float,
    rh_deficit: float,
    vpd_err: float,
    vpd_control_active: bool,
    temp_threshold_c: float,
) -> bool:
    if role is ActuatorRole.HEATER:
        return temp_err <= -temp_threshold_c
    if role is ActuatorRole.COOLER:
        return temp_err >= temp_threshold_c
    if role is ActuatorRole.DEHUMIDIFIER:
        return rh_excess >= CLIMATE_RH_EXCESS_TRIGGER_PCT or (
            vpd_control_active and vpd_err <= -CLIMATE_VPD_ERR_DRY_TRIGGER_KPA
        )
    if role is ActuatorRole.HUMIDIFIER:
        return rh_deficit >= CLIMATE_RH_EXCESS_TRIGGER_PCT or (
            vpd_control_active and vpd_err >= CLIMATE_VPD_ERR_DRY_TRIGGER_KPA
        )
    return False


def _appliance_overshot_opposite(role: ActuatorRole, signals: CapacityTickSignals) -> bool:
    if role is ActuatorRole.HEATER:
        return signals.temp_err > 0.0
    if role is ActuatorRole.COOLER:
        return signals.temp_err < 0.0
    if role is ActuatorRole.HUMIDIFIER:
        return signals.need_drying
    if role is ActuatorRole.DEHUMIDIFIER:
        return signals.need_humidifying
    return False


def _is_nonempty_role_load(rl: RoleLoadCounters) -> bool:
    return (
        rl.demand_hours > 0.0
        or rl.saturated_hours > 0.0
        or rl.user_capped_hours > 0.0
        or rl.idle_overshoot_hours > 0.0
        or rl.thermal_dimming_hours > 0.0
        or rl.cycles > 0
        or rl.cycle_guard_hits > 0
        or rl.lights_on_min_hours > 0.0
        or rl.lights_on_hours > 0.0
    )


def _update_binary_appliance_role(
    role: ActuatorRole,
    *,
    rl: RoleLoadCounters,
    prev_sat_sec: float,
    role_cmds: Sequence[ActuatorCommand],
    act_by_id: Mapping[str, ActuatorStateSnapshot],
    signals: CapacityTickSignals,
    dt_hours: float,
    any_limited_roles: frozenset[str],
    observed_hours: float,
) -> tuple[RoleLoadCounters, float, CapacityState]:
    """Update saturation, short-cycling, and idle-overshoot counters for one binary appliance."""
    active_demand = any(c.turn_on and c.reason_key != "min_on_cycle_guard" for c in role_cmds)
    new_cycles = sum(
        1
        for c in role_cmds
        if c.turn_on and (act := act_by_id.get(c.actuator_id)) is not None and not act.is_on
    )
    new_guard_hits = sum(
        1 for c in role_cmds if c.reason_key in ("min_on_cycle_guard", "min_off_cycle_guard")
    )
    in_guard_overshoot = any(
        c.turn_on and c.reason_key == "min_on_cycle_guard" for c in role_cmds
    ) and _appliance_overshot_opposite(role, signals)

    err_persists = _appliance_error_persists(
        role,
        temp_err=signals.temp_err,
        rh_excess=signals.rh_excess,
        rh_deficit=signals.rh_deficit,
        vpd_err=signals.vpd_err,
        vpd_control_active=signals.vpd_control_active,
        temp_threshold_c=CLIMATE_TEMP_ERR_TRIGGER_C,
    )
    # Never credit hardware saturation when explained by a mutual conflict or user cap.
    sat_eligible = (
        active_demand
        and err_persists
        and signals.climate_conflict is None
        and role.value not in any_limited_roles
    )
    next_sat_sec, is_saturated = _advance_saturation_timer(
        prev_sat_sec,
        active=sat_eligible,
        dt_seconds=signals.dt_seconds,
    )
    updated = RoleLoadCounters(
        demand_hours=round(rl.demand_hours + (dt_hours if active_demand else 0.0), 4),
        saturated_hours=round(rl.saturated_hours + (dt_hours if is_saturated else 0.0), 4),
        user_capped_hours=rl.user_capped_hours,
        idle_overshoot_hours=round(
            rl.idle_overshoot_hours + (dt_hours if in_guard_overshoot else 0.0), 4
        ),
        thermal_dimming_hours=rl.thermal_dimming_hours,
        cycles=rl.cycles + new_cycles,
        cycle_guard_hits=rl.cycle_guard_hits + new_guard_hits,
        lights_on_min_hours=rl.lights_on_min_hours,
        lights_on_hours=rl.lights_on_hours,
    )
    if is_saturated:
        state: CapacityState = "at_capacity"
    elif in_guard_overshoot or is_appliance_oversized(updated, observed_hours=observed_hours):
        state = "idle_overshoot"
    else:
        state = "ok"
    return updated, next_sat_sec, state


def _evaluate_exhaust_capacity(
    rl: RoleLoadCounters,
    signals: CapacityTickSignals,
    *,
    dt_hours: float,
    any_limited_roles: frozenset[str],
    relevant_limited_roles: frozenset[str],
    observed_hours: float,
) -> tuple[RoleLoadCounters, CapacityState]:
    """Update exhaust saturation, user-capped, and lights-on min-pinned counters."""
    exh_role = ActuatorRole.EXHAUST_FAN.value
    cool_err_persists = (
        signals.need_cooling and signals.can_vent_cool and signals.temp_err >= _EXHAUST_TEMP_ERR_C
    )
    dry_err_persists = (
        signals.need_drying
        and signals.can_vent_dry
        and (
            signals.rh_excess >= CLIMATE_RH_EXCESS_TRIGGER_PCT
            or (signals.vpd_control_active and signals.vpd_err <= -CLIMATE_VPD_ERR_DRY_TRIGGER_KPA)
        )
    )
    # Require physical intake feasibility, no conflict, and no user cap.
    is_saturated = (
        signals.exhaust_fan_saturated
        and (cool_err_persists or dry_err_persists)
        and signals.climate_conflict is None
        and exh_role not in any_limited_roles
    )
    updated = RoleLoadCounters(
        demand_hours=round(
            rl.demand_hours + (dt_hours if signals.exhaust_above_baseline else 0.0), 4
        ),
        saturated_hours=round(rl.saturated_hours + (dt_hours if is_saturated else 0.0), 4),
        user_capped_hours=round(
            rl.user_capped_hours + (dt_hours if signals.exhaust_user_capped else 0.0), 4
        ),
        idle_overshoot_hours=rl.idle_overshoot_hours,
        thermal_dimming_hours=rl.thermal_dimming_hours,
        cycles=rl.cycles,
        cycle_guard_hits=rl.cycle_guard_hits,
        lights_on_min_hours=round(
            rl.lights_on_min_hours
            + (dt_hours if (signals.is_lights_on and signals.exhaust_at_min_in_band) else 0.0),
            4,
        ),
        lights_on_hours=round(rl.lights_on_hours + (dt_hours if signals.is_lights_on else 0.0), 4),
    )
    if exh_role in relevant_limited_roles:
        state: CapacityState = "user_limited"
    elif is_saturated:
        state = "at_capacity"
    elif is_exhaust_oversized(updated, observed_hours=observed_hours):
        state = "idle_overshoot"
    else:
        state = "ok"
    return updated, state


def _evaluate_light_and_circulation_capacity(
    next_load: dict[str, RoleLoadCounters],
    states: dict[str, CapacityState],
    *,
    cmds_by_role: Mapping[ActuatorRole, list[ActuatorCommand]],
    signals: CapacityTickSignals,
    dt_hours: float,
    relevant_limited: frozenset[str],
) -> None:
    """Update grow-light PPFD/thermal-dimming and circulation user-capped counters."""
    light_cmds = cmds_by_role.get(ActuatorRole.GROW_LIGHT)
    if light_cmds:
        light_key = ActuatorRole.GROW_LIGHT.value
        rl = next_load.get(light_key, RoleLoadCounters())
        light_on = any(c.turn_on for c in light_cmds)
        updated_light = replace(
            rl,
            demand_hours=round(rl.demand_hours + (dt_hours if light_on else 0.0), 4),
            saturated_hours=round(
                rl.saturated_hours + (dt_hours if signals.light_ppfd_saturated else 0.0), 4
            ),
            user_capped_hours=round(
                rl.user_capped_hours + (dt_hours if signals.light_user_capped else 0.0), 4
            ),
            thermal_dimming_hours=round(
                rl.thermal_dimming_hours + (dt_hours if signals.light_thermal_dimming else 0.0),
                4,
            ),
        )
        if _is_nonempty_role_load(updated_light):
            next_load[light_key] = updated_light
        if light_key in relevant_limited:
            states[light_key] = "user_limited"
        elif signals.light_ppfd_saturated:
            states[light_key] = "at_capacity"

    if cmds_by_role.get(ActuatorRole.CIRCULATION_FAN):
        circ_key = ActuatorRole.CIRCULATION_FAN.value
        rl = next_load.get(circ_key, RoleLoadCounters())
        updated_circ = replace(
            rl,
            user_capped_hours=round(
                rl.user_capped_hours + (dt_hours if signals.circ_user_capped else 0.0), 4
            ),
        )
        if _is_nonempty_role_load(updated_circ):
            next_load[circ_key] = updated_circ
        if circ_key in relevant_limited:
            states[circ_key] = "user_limited"


def evaluate_capacity_diagnostics(
    prev_counters: PersistentCounters,
    signals: CapacityTickSignals,
) -> CapacityTickOutcome:
    """Advance per-role load counters, saturation timers, and live capacity states."""
    prev_load = dict(prev_counters.role_load)
    prev_sat = dict(prev_counters.saturation_active_seconds)

    relevant_limited = frozenset(s.role.value for s in signals.limited_actuators if s.relevant)
    any_limited = frozenset(s.role.value for s in signals.limited_actuators)

    # Exclude tending and degraded-sensor ticks from capacity counters and saturation timers.
    if signals.tending_active or not signals.has_grow_metrics:
        preserved_sat = {
            k: v for k, v in prev_sat.items() if k not in _BINARY_APPLIANCE_ROLE_KEYS and v > 0.0
        }
        live_states: tuple[tuple[str, CapacityState], ...] = tuple(
            (r, "user_limited") for r in sorted(relevant_limited)
        )
        return CapacityTickOutcome(
            role_load=prev_counters.role_load,
            saturation_active_seconds=tuple(sorted(preserved_sat.items())),
            capacity_states=live_states,
        )

    dt_hours = max(0.0, signals.dt_seconds) / _SECONDS_PER_HOUR
    observed_hours = prev_counters.unmet_demand.observed_hours + dt_hours

    cmds_by_role: dict[ActuatorRole, list[ActuatorCommand]] = {}
    for cmd in signals.commands:
        cmds_by_role.setdefault(cmd.role, []).append(cmd)
    act_by_id = {act.actuator_id: act for act in signals.actuators}

    next_load = dict(prev_load)
    next_sat = {k: v for k, v in prev_sat.items() if k not in _BINARY_APPLIANCE_ROLE_KEYS}
    states: dict[str, CapacityState] = {}

    for role in _BINARY_APPLIANCE_ROLES:
        role_cmds = cmds_by_role.get(role)
        if not role_cmds:
            continue
        updated_rl, sat_sec, state = _update_binary_appliance_role(
            role,
            rl=next_load.get(role.value, RoleLoadCounters()),
            prev_sat_sec=prev_sat.get(role.value, 0.0),
            role_cmds=role_cmds,
            act_by_id=act_by_id,
            signals=signals,
            dt_hours=dt_hours,
            any_limited_roles=any_limited,
            observed_hours=observed_hours,
        )
        if _is_nonempty_role_load(updated_rl):
            next_load[role.value] = updated_rl
        if sat_sec > 0.0:
            next_sat[role.value] = sat_sec
        if state != "ok":
            states[role.value] = state

    if cmds_by_role.get(ActuatorRole.EXHAUST_FAN):
        exh_key = ActuatorRole.EXHAUST_FAN.value
        updated_exh, exh_state = _evaluate_exhaust_capacity(
            next_load.get(exh_key, RoleLoadCounters()),
            signals,
            dt_hours=dt_hours,
            any_limited_roles=any_limited,
            relevant_limited_roles=relevant_limited,
            observed_hours=observed_hours,
        )
        if _is_nonempty_role_load(updated_exh):
            next_load[exh_key] = updated_exh
        if exh_state != "ok":
            states[exh_key] = exh_state

    _evaluate_light_and_circulation_capacity(
        next_load,
        states,
        cmds_by_role=cmds_by_role,
        signals=signals,
        dt_hours=dt_hours,
        relevant_limited=relevant_limited,
    )

    return CapacityTickOutcome(
        role_load=tuple(sorted(next_load.items())),
        saturation_active_seconds=tuple(sorted((k, v) for k, v in next_sat.items() if v > 0.0)),
        capacity_states=tuple(sorted(states.items())),
    )


def reconcile_lung_assist_capacity(
    *,
    role_load: Sequence[tuple[str, RoleLoadCounters]],
    saturation_active_seconds: Sequence[tuple[str, float]],
    capacity_states: Sequence[tuple[str, CapacityState]],
    room_vent_relevant_limited: bool,
    inp: LungAssistCapacityInput,
) -> LungAssistCapacityOutcome:
    """Track sustained Lung-Room assist shortfalls so rollback never hides saturation."""
    load_map = dict(role_load)
    sat_map = dict(saturation_active_seconds)
    state_map = dict(capacity_states)

    if inp.room_vent_oob and inp.dt_obs_hours > 0.0:
        vent_key = ActuatorRole.ROOM_VENTILATION.value
        vent_rl = load_map.get(vent_key, RoleLoadCounters())
        load_map[vent_key] = replace(
            vent_rl,
            user_capped_hours=round(vent_rl.user_capped_hours + inp.dt_obs_hours, 4),
        )
    if room_vent_relevant_limited:
        state_map[ActuatorRole.ROOM_VENTILATION.value] = "user_limited"

    axes: tuple[tuple[ActuatorRole, bool, bool], ...] = (
        (ActuatorRole.COOLER, inp.cool_assisted, inp.req_cool),
        (ActuatorRole.HEATER, inp.heat_assisted, inp.req_heat),
        (ActuatorRole.DEHUMIDIFIER, inp.dehum_assisted, inp.req_dehum),
        (ActuatorRole.HUMIDIFIER, inp.hum_assisted, inp.req_hum),
    )
    suppress_rollback: dict[ActuatorRole, bool] = {}
    vent_demand_credited = False
    vent_sat_credited = False

    for role, assisted, requested in axes:
        timer_key = f"room_assist:{role.value}"
        has_dedicated_appliance = role in inp.active_roles
        err_persists = _appliance_error_persists(
            role,
            temp_err=inp.temp_err,
            rh_excess=inp.rh_excess,
            rh_deficit=inp.rh_deficit,
            vpd_err=inp.vpd_err,
            vpd_control_active=inp.vpd_control_active,
            temp_threshold_c=_ROOM_ASSIST_TEMP_ERR_C,
        )
        # Do not credit saturation while KWL user cap or a mutual conflict explains the shortfall.
        blocked_by_cap = (not has_dedicated_appliance) and inp.room_vent_oob
        active = (
            assisted
            and requested
            and err_persists
            and not blocked_by_cap
            and inp.climate_conflict is None
        )
        next_sec, sustained = _advance_saturation_timer(
            sat_map.get(timer_key, 0.0),
            active=active,
            dt_seconds=inp.dt_seconds,
        )
        if next_sec > 0.0:
            sat_map[timer_key] = next_sec
        else:
            sat_map.pop(timer_key, None)

        if not (assisted and requested) or inp.dt_obs_hours <= 0.0:
            continue

        if has_dedicated_appliance:
            # Separate Lung-Room appliance counters from tent appliances so dual setups
            # never double-count demand or saturation hours into the same role_load key.
            target_key = lung_room_role_load_key(role)
            rl = load_map.get(target_key, RoleLoadCounters())
            load_map[target_key] = replace(
                rl,
                demand_hours=round(rl.demand_hours + inp.dt_obs_hours, 4),
                saturated_hours=round(
                    rl.saturated_hours + (inp.dt_obs_hours if sustained else 0.0), 4
                ),
            )
            if sustained and state_map.get(target_key) != "user_limited":
                state_map[target_key] = "at_capacity"
        else:
            vent_key = ActuatorRole.ROOM_VENTILATION.value
            if not vent_demand_credited:
                vent_rl = load_map.get(vent_key, RoleLoadCounters())
                load_map[vent_key] = replace(
                    vent_rl,
                    demand_hours=round(vent_rl.demand_hours + inp.dt_obs_hours, 4),
                )
                vent_demand_credited = True
            if sustained:
                # Passive KWL boost alone cannot hold the tent after 30 min: stop erasing
                # unmet_demand so Setup Advisor sees the shortfall, and mark KWL at capacity.
                if not vent_sat_credited:
                    vent_rl = load_map.get(vent_key, RoleLoadCounters())
                    load_map[vent_key] = replace(
                        vent_rl,
                        saturated_hours=round(vent_rl.saturated_hours + inp.dt_obs_hours, 4),
                    )
                    vent_sat_credited = True
                if state_map.get(vent_key) != "user_limited":
                    state_map[vent_key] = "at_capacity"
                suppress_rollback[role] = True

    return LungAssistCapacityOutcome(
        role_load=tuple(sorted((k, v) for k, v in load_map.items() if _is_nonempty_role_load(v))),
        saturation_active_seconds=tuple(sorted((k, v) for k, v in sat_map.items() if v > 0.0)),
        capacity_states=tuple(sorted(state_map.items())),
        suppress_unmet_cool_rollback=suppress_rollback.get(ActuatorRole.COOLER, False),
        suppress_unmet_heat_rollback=suppress_rollback.get(ActuatorRole.HEATER, False),
        suppress_unmet_dehum_rollback=suppress_rollback.get(ActuatorRole.DEHUMIDIFIER, False),
        suppress_unmet_hum_rollback=suppress_rollback.get(ActuatorRole.HUMIDIFIER, False),
    )
