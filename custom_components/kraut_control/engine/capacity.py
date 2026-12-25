"""Pure per-role actuator capacity, saturation, and oversizing diagnostics."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Final

from ..coercion import ensure_utc
from ..const import (
    CLIMATE_RH_EXCESS_TRIGGER_PCT,
    CLIMATE_TEMP_ERR_TRIGGER_C,
    CLIMATE_VPD_ERR_DRY_TRIGGER_KPA,
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_OVERSIZING_EXHAUST_MIN_LIT_HOURS,
    DEFAULT_OVERSIZING_EXHAUST_MIN_RATIO,
    DEFAULT_OVERSIZING_IDLE_OVERSHOOT_PCT,
    DEFAULT_OVERSIZING_MIN_CYCLES_PER_HOUR,
    DEFAULT_OVERSIZING_MIN_GUARD_HITS,
    DEFAULT_OVERSIZING_WARMUP_HOURS,
)
from .cycle_guards import (
    REASON_MIN_OFF_CYCLE_GUARD,
    REASON_MIN_ON_CYCLE_GUARD,
)
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    CapacityState,
    ClimateConflict,
    LimitedActuatorSummary,
    PersistentCounters,
    PriorityTier,
    RoleLoadCounters,
    advance_hysteresis_timer,
)

_SECONDS_PER_HOUR: Final = 3600.0
_ROOM_ASSIST_TEMP_ERR_C: Final = 0.5
_EXHAUST_TEMP_ERR_C: Final = 0.5
_MIN_CYCLES_DEMAND_HOURS: Final = 2.0
_OVERSIZING_EXHAUST_MAX_SAT_PCT: Final = 2.0
_OVERSIZING_EXHAUST_MAX_UNMET_PCT: Final = 5.0

_BINARY_APPLIANCE_ROLES: Final[tuple[ActuatorRole, ...]] = (
    ActuatorRole.DEHUMIDIFIER,
    ActuatorRole.HUMIDIFIER,
    ActuatorRole.HEATER,
    ActuatorRole.COOLER,
)
_BINARY_APPLIANCE_ROLE_KEYS: Final[frozenset[str]] = frozenset(
    r.value for r in _BINARY_APPLIANCE_ROLES
)
_CYCLE_GUARD_REASONS: Final[frozenset[str]] = frozenset(
    {REASON_MIN_ON_CYCLE_GUARD, REASON_MIN_OFF_CYCLE_GUARD}
)
LUNG_ROOM_ROLE_LOAD_PREFIX: Final = "lung_room:"
ROOM_ASSIST_SATURATION_PREFIX: Final = "room_assist:"
_EMPTY_ROLE_LOAD: Final = RoleLoadCounters()


def lung_room_role_load_key(role: ActuatorRole) -> str:
    """Return the dedicated Lung-Room key for ``role_load`` and ``capacity_states``."""
    return f"{LUNG_ROOM_ROLE_LOAD_PREFIX}{role.value}"


def room_assist_saturation_key(role: ActuatorRole) -> str:
    """Return the saturation timer key for Lung-Room assist on ``role``."""
    return f"{ROOM_ASSIST_SATURATION_PREFIX}{role.value}"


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
    now_utc: datetime | None = None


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
    suppress_unmet_rollback_roles: frozenset[ActuatorRole] = frozenset()


def _non_negative_finite(value: float) -> float:
    """Return ``value`` if finite and strictly positive, else ``0.0`` (normalizing ``-0.0``)."""
    return value if (math.isfinite(value) and value > 0.0) else 0.0


def _accumulate_non_negative(prev: float, delta: float, ndigits: int = 4) -> float:
    """Add a finite positive ``delta`` to sanitized ``prev``, guarding float overflow."""
    base = _non_negative_finite(prev)
    if not math.isfinite(delta) or delta <= 0.0:
        return round(base, ndigits) + 0.0
    total = base + delta
    if not math.isfinite(total):
        return round(base, ndigits) + 0.0
    return round(total, ndigits) + 0.0


def _is_finite_ge(value: float, threshold: float) -> bool:
    """Return True when ``value`` is finite and ``>= threshold``."""
    return math.isfinite(value) and value >= threshold


def _is_finite_le(value: float, threshold: float) -> bool:
    """Return True when ``value`` is finite and ``<= threshold``."""
    return math.isfinite(value) and value <= threshold


def _is_excluded_active(act: ActuatorStateSnapshot, now_utc: datetime | None) -> bool:
    """Return True when ``act`` has an active (unexpired) exclusion at ``now_utc``."""
    return act.excluded and (
        act.excluded_until is None
        or now_utc is None
        or ensure_utc(act.excluded_until) > ensure_utc(now_utc)
    )


def _is_command_blocked_by_override(
    cmd: ActuatorCommand,
    act: ActuatorStateSnapshot | None,
    now_utc: datetime | None,
) -> bool:
    """Return True when an active exclusion or P2-P4 manual hold suppresses ``cmd``."""
    if act is None:
        return False
    # Match adapter dispatch semantics: only P0 OFF cutoffs bypass exclusion, while P0/P1 bypass hold.
    is_p0_cutoff = cmd.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not cmd.turn_on
    if not is_p0_cutoff and _is_excluded_active(act, now_utc):
        return True
    if cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
        return False
    return (
        now_utc is not None
        and act.manual_hold_until is not None
        and ensure_utc(act.manual_hold_until) > ensure_utc(now_utc)
    )


def _lookup_actuator(
    cmd: ActuatorCommand,
    *,
    act_by_key: Mapping[tuple[str, ActuatorRole], ActuatorStateSnapshot],
    act_by_id: Mapping[str, ActuatorStateSnapshot],
) -> ActuatorStateSnapshot | None:
    """Resolve the snapshot for ``cmd``, preferring exact ``(actuator_id, role)`` matches."""
    return act_by_key.get((cmd.actuator_id, cmd.role)) or act_by_id.get(cmd.actuator_id)


def _effective_role_commands(
    role_cmds: Sequence[ActuatorCommand] | None,
    *,
    act_by_key: Mapping[tuple[str, ActuatorRole], ActuatorStateSnapshot],
    act_by_id: Mapping[str, ActuatorStateSnapshot],
    now_utc: datetime | None,
) -> tuple[ActuatorCommand, ...]:
    """Return commands for one role not suppressed by active exclusions or manual holds."""
    if not role_cmds:
        return ()
    return tuple(
        cmd
        for cmd in role_cmds
        if not _is_command_blocked_by_override(
            cmd,
            _lookup_actuator(cmd, act_by_key=act_by_key, act_by_id=act_by_id),
            now_utc,
        )
    )


def is_appliance_oversized(rl: RoleLoadCounters, *, observed_hours: float) -> bool:
    """Return True when an appliance shows 7-day short-cycling or repeated band overshoot."""
    if not math.isfinite(observed_hours) or observed_hours < DEFAULT_OVERSIZING_WARMUP_HOURS:
        return False
    demand_hours = _non_negative_finite(rl.demand_hours)
    short_cycling = (
        demand_hours >= _MIN_CYCLES_DEMAND_HOURS
        and (rl.cycles / demand_hours) >= DEFAULT_OVERSIZING_MIN_CYCLES_PER_HOUR
        and rl.cycle_guard_hits >= DEFAULT_OVERSIZING_MIN_GUARD_HITS
    )
    overshoot_hours = _non_negative_finite(rl.idle_overshoot_hours)
    overshoot_pct = (overshoot_hours / observed_hours) * 100.0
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
        not math.isfinite(observed_hours)
        or observed_hours < DEFAULT_OVERSIZING_WARMUP_HOURS
        or not math.isfinite(rl.lights_on_hours)
        or rl.lights_on_hours < DEFAULT_OVERSIZING_EXHAUST_MIN_LIT_HOURS
        or not math.isfinite(rl.saturated_hours)
        or not math.isfinite(rl.lights_on_min_hours)
        or not math.isfinite(unmet_cool_pct)
        or not math.isfinite(unmet_dehum_pct)
    ):
        return False
    sat_pct = (max(0.0, rl.saturated_hours) / observed_hours) * 100.0
    if (
        sat_pct >= _OVERSIZING_EXHAUST_MAX_SAT_PCT
        or unmet_cool_pct >= _OVERSIZING_EXHAUST_MAX_UNMET_PCT
        or unmet_dehum_pct >= _OVERSIZING_EXHAUST_MAX_UNMET_PCT
    ):
        return False
    return (
        max(0.0, rl.lights_on_min_hours) / rl.lights_on_hours
    ) >= DEFAULT_OVERSIZING_EXHAUST_MIN_RATIO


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
        return _is_finite_le(temp_err, -temp_threshold_c)
    if role is ActuatorRole.COOLER:
        return _is_finite_ge(temp_err, temp_threshold_c)
    if role is ActuatorRole.DEHUMIDIFIER:
        return _is_finite_ge(rh_excess, CLIMATE_RH_EXCESS_TRIGGER_PCT) or (
            vpd_control_active and _is_finite_le(vpd_err, -CLIMATE_VPD_ERR_DRY_TRIGGER_KPA)
        )
    return _is_finite_ge(rh_deficit, CLIMATE_RH_EXCESS_TRIGGER_PCT) or (
        vpd_control_active and _is_finite_ge(vpd_err, CLIMATE_VPD_ERR_DRY_TRIGGER_KPA)
    )


def _appliance_overshot_opposite(role: ActuatorRole, signals: CapacityTickSignals) -> bool:
    if role is ActuatorRole.HEATER:
        return math.isfinite(signals.temp_err) and signals.temp_err > 0.0
    if role is ActuatorRole.COOLER:
        return math.isfinite(signals.temp_err) and signals.temp_err < 0.0
    if role is ActuatorRole.HUMIDIFIER:
        return signals.need_drying
    return signals.need_humidifying


def _update_binary_appliance_role(
    role: ActuatorRole,
    *,
    rl: RoleLoadCounters,
    prev_sat_sec: float,
    effective_cmds: Sequence[ActuatorCommand],
    act_by_key: Mapping[tuple[str, ActuatorRole], ActuatorStateSnapshot],
    act_by_id: Mapping[str, ActuatorStateSnapshot],
    signals: CapacityTickSignals,
    dt_seconds: float,
    dt_hours: float,
    any_limited_roles: frozenset[str],
    relevant_limited_roles: frozenset[str],
    observed_hours: float,
) -> tuple[RoleLoadCounters, float, CapacityState]:
    """Update saturation, short-cycling, and idle-overshoot counters for one binary appliance."""
    active_demand = any(
        c.turn_on and c.reason_key != REASON_MIN_ON_CYCLE_GUARD for c in effective_cmds
    )
    new_cycles = sum(
        1
        for c in effective_cmds
        if c.turn_on
        and c.reason_key != REASON_MIN_ON_CYCLE_GUARD
        and (act := _lookup_actuator(c, act_by_key=act_by_key, act_by_id=act_by_id)) is not None
        and not act.is_on
    )
    new_guard_hits = sum(1 for c in effective_cmds if c.reason_key in _CYCLE_GUARD_REASONS)
    in_guard_overshoot = any(
        c.turn_on and c.reason_key == REASON_MIN_ON_CYCLE_GUARD for c in effective_cmds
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
        dt_seconds=dt_seconds,
    )
    updated = replace(
        rl,
        demand_hours=_accumulate_non_negative(rl.demand_hours, dt_hours if active_demand else 0.0),
        saturated_hours=_accumulate_non_negative(
            rl.saturated_hours, dt_hours if is_saturated else 0.0
        ),
        idle_overshoot_hours=_accumulate_non_negative(
            rl.idle_overshoot_hours, dt_hours if in_guard_overshoot else 0.0
        ),
        cycles=max(0, rl.cycles) + new_cycles,
        cycle_guard_hits=max(0, rl.cycle_guard_hits) + new_guard_hits,
    )
    if not effective_cmds:
        state: CapacityState = "ok"
    elif role.value in relevant_limited_roles:
        state = "user_limited"
    elif is_saturated:
        state = "at_capacity"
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
    unmet_cool_pct: float,
    unmet_dehum_pct: float,
) -> tuple[RoleLoadCounters, CapacityState]:
    """Update exhaust saturation, user-capped, and lights-on min-pinned counters."""
    exh_role = ActuatorRole.EXHAUST_FAN.value
    cool_err_persists = (
        signals.need_cooling
        and signals.can_vent_cool
        and _is_finite_ge(signals.temp_err, _EXHAUST_TEMP_ERR_C)
    )
    dry_err_persists = (
        signals.need_drying
        and signals.can_vent_dry
        and (
            _is_finite_ge(signals.rh_excess, CLIMATE_RH_EXCESS_TRIGGER_PCT)
            or (
                signals.vpd_control_active
                and _is_finite_le(signals.vpd_err, -CLIMATE_VPD_ERR_DRY_TRIGGER_KPA)
            )
        )
    )
    # Require physical intake feasibility, no conflict, and no user cap.
    is_saturated = (
        signals.exhaust_fan_saturated
        and (cool_err_persists or dry_err_persists)
        and signals.climate_conflict is None
        and exh_role not in any_limited_roles
    )
    updated = replace(
        rl,
        demand_hours=_accumulate_non_negative(
            rl.demand_hours, dt_hours if signals.exhaust_above_baseline else 0.0
        ),
        saturated_hours=_accumulate_non_negative(
            rl.saturated_hours, dt_hours if is_saturated else 0.0
        ),
        user_capped_hours=_accumulate_non_negative(
            rl.user_capped_hours, dt_hours if signals.exhaust_user_capped else 0.0
        ),
        lights_on_min_hours=_accumulate_non_negative(
            rl.lights_on_min_hours,
            dt_hours if (signals.is_lights_on and signals.exhaust_at_min_in_band) else 0.0,
        ),
        lights_on_hours=_accumulate_non_negative(
            rl.lights_on_hours, dt_hours if signals.is_lights_on else 0.0
        ),
    )
    if exh_role in relevant_limited_roles:
        state: CapacityState = "user_limited"
    elif is_saturated:
        state = "at_capacity"
    elif is_exhaust_oversized(
        updated,
        observed_hours=observed_hours,
        unmet_cool_pct=unmet_cool_pct,
        unmet_dehum_pct=unmet_dehum_pct,
    ):
        state = "idle_overshoot"
    else:
        state = "ok"
    return updated, state


def _evaluate_light_and_circulation_capacity(
    next_load: dict[str, RoleLoadCounters],
    states: dict[str, CapacityState],
    *,
    light_cmds: Sequence[ActuatorCommand],
    circ_cmds: Sequence[ActuatorCommand],
    signals: CapacityTickSignals,
    dt_hours: float,
    any_limited: frozenset[str],
    relevant_limited: frozenset[str],
) -> None:
    """Update grow-light PPFD/thermal-dimming and circulation user-capped counters."""
    if light_cmds:
        light_key = ActuatorRole.GROW_LIGHT.value
        rl = next_load.get(light_key, _EMPTY_ROLE_LOAD)
        light_on = any(c.turn_on for c in light_cmds)
        light_saturated = (
            signals.light_ppfd_saturated
            and not signals.light_user_capped
            and light_key not in any_limited
        )
        next_load[light_key] = replace(
            rl,
            demand_hours=_accumulate_non_negative(rl.demand_hours, dt_hours if light_on else 0.0),
            saturated_hours=_accumulate_non_negative(
                rl.saturated_hours, dt_hours if light_saturated else 0.0
            ),
            user_capped_hours=_accumulate_non_negative(
                rl.user_capped_hours, dt_hours if signals.light_user_capped else 0.0
            ),
            thermal_dimming_hours=_accumulate_non_negative(
                rl.thermal_dimming_hours, dt_hours if signals.light_thermal_dimming else 0.0
            ),
        )
        if light_key in relevant_limited:
            states[light_key] = "user_limited"
        elif light_saturated:
            states[light_key] = "at_capacity"

    if circ_cmds:
        circ_key = ActuatorRole.CIRCULATION_FAN.value
        rl = next_load.get(circ_key, _EMPTY_ROLE_LOAD)
        next_load[circ_key] = replace(
            rl,
            user_capped_hours=_accumulate_non_negative(
                rl.user_capped_hours, dt_hours if signals.circ_user_capped else 0.0
            ),
        )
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

    # Clear tent binary saturation timers during tending/degraded ticks while preserving
    # non-tent (e.g. room_assist:*) timers and prior role_load counters.
    if signals.tending_active or not signals.has_grow_metrics:
        preserved_sat = {
            k: v
            for k, v in prev_sat.items()
            if k and k not in _BINARY_APPLIANCE_ROLE_KEYS and math.isfinite(v) and v > 0.0
        }
        live_states: tuple[tuple[str, CapacityState], ...] = tuple(
            (r, "user_limited") for r in sorted(relevant_limited)
        )
        return CapacityTickOutcome(
            role_load=prev_counters.role_load,
            saturation_active_seconds=tuple(sorted(preserved_sat.items())),
            capacity_states=live_states,
        )

    safe_dt_seconds = _non_negative_finite(signals.dt_seconds)
    dt_hours = safe_dt_seconds / _SECONDS_PER_HOUR
    observed_hours = _accumulate_non_negative(prev_counters.unmet_demand.observed_hours, dt_hours)

    cmds_by_role: dict[ActuatorRole, list[ActuatorCommand]] = {}
    for cmd in signals.commands:
        cmds_by_role.setdefault(cmd.role, []).append(cmd)
    act_by_key = {(act.actuator_id, act.role): act for act in signals.actuators}
    act_by_id = {act.actuator_id: act for act in signals.actuators}

    next_load = dict(prev_load)
    next_sat = {
        k: v
        for k, v in prev_sat.items()
        if k and k not in _BINARY_APPLIANCE_ROLE_KEYS and math.isfinite(v) and v > 0.0
    }
    states: dict[str, CapacityState] = {}

    for role in _BINARY_APPLIANCE_ROLES:
        role_cmds = cmds_by_role.get(role)
        if not role_cmds:
            continue
        effective_cmds = _effective_role_commands(
            role_cmds,
            act_by_key=act_by_key,
            act_by_id=act_by_id,
            now_utc=signals.now_utc,
        )
        updated_rl, sat_sec, state = _update_binary_appliance_role(
            role,
            rl=next_load.get(role.value, _EMPTY_ROLE_LOAD),
            prev_sat_sec=prev_sat.get(role.value, 0.0),
            effective_cmds=effective_cmds,
            act_by_key=act_by_key,
            act_by_id=act_by_id,
            signals=signals,
            dt_seconds=safe_dt_seconds,
            dt_hours=dt_hours,
            any_limited_roles=any_limited,
            relevant_limited_roles=relevant_limited,
            observed_hours=observed_hours,
        )
        next_load[role.value] = updated_rl
        if sat_sec > 0.0:
            next_sat[role.value] = sat_sec
        if state != "ok":
            states[role.value] = state

    exh_cmds = _effective_role_commands(
        cmds_by_role.get(ActuatorRole.EXHAUST_FAN),
        act_by_key=act_by_key,
        act_by_id=act_by_id,
        now_utc=signals.now_utc,
    )
    if exh_cmds:
        exh_key = ActuatorRole.EXHAUST_FAN.value
        unmet = prev_counters.unmet_demand
        unmet_cool_pct = (
            (_non_negative_finite(unmet.unmet_cooling_hours) / observed_hours) * 100.0
            if observed_hours > 0.0
            else 0.0
        )
        unmet_dehum_pct = (
            (_non_negative_finite(unmet.unmet_dehumidify_hours) / observed_hours) * 100.0
            if observed_hours > 0.0
            else 0.0
        )
        updated_exh, exh_state = _evaluate_exhaust_capacity(
            next_load.get(exh_key, _EMPTY_ROLE_LOAD),
            signals,
            dt_hours=dt_hours,
            any_limited_roles=any_limited,
            relevant_limited_roles=relevant_limited,
            observed_hours=observed_hours,
            unmet_cool_pct=unmet_cool_pct,
            unmet_dehum_pct=unmet_dehum_pct,
        )
        next_load[exh_key] = updated_exh
        if exh_state != "ok":
            states[exh_key] = exh_state

    _evaluate_light_and_circulation_capacity(
        next_load,
        states,
        light_cmds=_effective_role_commands(
            cmds_by_role.get(ActuatorRole.GROW_LIGHT),
            act_by_key=act_by_key,
            act_by_id=act_by_id,
            now_utc=signals.now_utc,
        ),
        circ_cmds=_effective_role_commands(
            cmds_by_role.get(ActuatorRole.CIRCULATION_FAN),
            act_by_key=act_by_key,
            act_by_id=act_by_id,
            now_utc=signals.now_utc,
        ),
        signals=signals,
        dt_hours=dt_hours,
        any_limited=any_limited,
        relevant_limited=relevant_limited,
    )

    return CapacityTickOutcome(
        role_load=tuple(
            sorted((k, v) for k, v in next_load.items() if k and v != _EMPTY_ROLE_LOAD)
        ),
        saturation_active_seconds=tuple(
            sorted((k, v) for k, v in next_sat.items() if k and math.isfinite(v) and v > 0.0)
        ),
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
    sat_map = {k: v for k, v in saturation_active_seconds if k and math.isfinite(v) and v > 0.0}
    state_map = dict(capacity_states)

    safe_dt_seconds = _non_negative_finite(inp.dt_seconds)
    dt_obs_hours = _non_negative_finite(inp.dt_obs_hours)
    vent_key = ActuatorRole.ROOM_VENTILATION.value

    if room_vent_relevant_limited:
        state_map[vent_key] = "user_limited"

    axes: tuple[tuple[ActuatorRole, bool, bool], ...] = (
        (ActuatorRole.COOLER, inp.cool_assisted, inp.req_cool),
        (ActuatorRole.HEATER, inp.heat_assisted, inp.req_heat),
        (ActuatorRole.DEHUMIDIFIER, inp.dehum_assisted, inp.req_dehum),
        (ActuatorRole.HUMIDIFIER, inp.hum_assisted, inp.req_hum),
    )
    suppress_rollback: set[ActuatorRole] = set()
    vent_demand_active = False
    vent_sat_active = False

    for role, assisted, requested in axes:
        timer_key = room_assist_saturation_key(role)
        has_dedicated_appliance = role in inp.active_roles
        target_key = lung_room_role_load_key(role) if has_dedicated_appliance else vent_key
        err_persists = _appliance_error_persists(
            role,
            temp_err=inp.temp_err,
            rh_excess=inp.rh_excess,
            rh_deficit=inp.rh_deficit,
            vpd_err=inp.vpd_err,
            vpd_control_active=inp.vpd_control_active,
            temp_threshold_c=_ROOM_ASSIST_TEMP_ERR_C,
        )
        # Do not credit saturation while a user cap or a mutual conflict explains the shortfall.
        blocked_by_cap = state_map.get(target_key) == "user_limited" or (
            not has_dedicated_appliance and inp.room_vent_oob
        )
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
            dt_seconds=safe_dt_seconds,
        )
        if next_sec > 0.0:
            sat_map[timer_key] = next_sec
        else:
            sat_map.pop(timer_key, None)

        if not (assisted and requested):
            continue

        if has_dedicated_appliance:
            # Separate Lung-Room appliance counters from tent appliances so dual setups
            # never double-count demand or saturation hours into the same role_load key.
            if dt_obs_hours > 0.0:
                rl = load_map.get(target_key, _EMPTY_ROLE_LOAD)
                load_map[target_key] = replace(
                    rl,
                    demand_hours=_accumulate_non_negative(rl.demand_hours, dt_obs_hours),
                    saturated_hours=_accumulate_non_negative(
                        rl.saturated_hours, dt_obs_hours if sustained else 0.0
                    ),
                )
            if sustained:
                state_map[target_key] = "at_capacity"
        else:
            vent_demand_active = True
            if sustained:
                # Passive KWL boost alone cannot hold the tent after 30 min: stop erasing
                # unmet_demand so Setup Advisor sees the shortfall, and mark KWL at capacity.
                vent_sat_active = True
                suppress_rollback.add(role)

    if vent_sat_active:
        state_map[vent_key] = "at_capacity"
    if dt_obs_hours > 0.0 and (inp.room_vent_oob or vent_demand_active or vent_sat_active):
        vent_rl = load_map.get(vent_key, _EMPTY_ROLE_LOAD)
        load_map[vent_key] = replace(
            vent_rl,
            demand_hours=_accumulate_non_negative(
                vent_rl.demand_hours, dt_obs_hours if vent_demand_active else 0.0
            ),
            saturated_hours=_accumulate_non_negative(
                vent_rl.saturated_hours, dt_obs_hours if vent_sat_active else 0.0
            ),
            user_capped_hours=_accumulate_non_negative(
                vent_rl.user_capped_hours, dt_obs_hours if inp.room_vent_oob else 0.0
            ),
        )

    return LungAssistCapacityOutcome(
        role_load=tuple(sorted((k, v) for k, v in load_map.items() if k and v != _EMPTY_ROLE_LOAD)),
        saturation_active_seconds=tuple(
            sorted((k, v) for k, v in sat_map.items() if k and math.isfinite(v) and v > 0.0)
        ),
        capacity_states=tuple(sorted(state_map.items())),
        suppress_unmet_rollback_roles=frozenset(suppress_rollback),
    )
