"""Pure deterministic counter integrators, equilibrium tracking, and limit timers."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Final, Literal

from ..const import (
    DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT,
    DEFAULT_DRYING_INTERVENTION_RESET_SECONDS,
    DEFAULT_LAMP_WARMUP_MAX_RISE_C,
    DEFAULT_LIGHT_DIM_CURVE_BUCKET_STEP_PCT,
    DEFAULT_LIGHT_DIM_CURVE_EMA_ALPHA,
    DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
    DEFAULT_LIMIT_RELEVANCE_SECONDS,
    DEFAULT_TICK_INTERVAL_SECONDS,
)
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    EnergyCounters,
    GrowthPhase,
    LimitedActuatorSummary,
    LimitInfo,
    PersistentCounters,
    PsychrometricMetrics,
    RoleLoadCounters,
    StabilityBreakdown,
    UnmetDemandCounters,
    UnmetDemandFlags,
    advance_hysteresis_timer,
)
from .photoperiod import integrate_dli_step
from .psychrometrics import carbon_filter_wear_multiplier
from .tick_status import TickContext, compute_stability_breakdown

_SECONDS_PER_HOUR: Final = 3600.0
# Continuous-time smoothing constant calibrated so alpha == 0.1 at the 30s default tick interval.
_STABILITY_EMA_TAU_SECONDS: Final = -DEFAULT_TICK_INTERVAL_SECONDS / math.log(0.9)

DRYING_EQUILIBRIUM_RESET_MARGIN_PCT: Final = 2.0

type DryingEquilibriumState = Literal[
    "ready", "holding", "paused_intervention", "reset_high_rh", "waiting_rh", "unavailable"
]

_TRACKED_ENERGY_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {
        ActuatorRole.GROW_LIGHT,
        ActuatorRole.EXHAUST_FAN,
        ActuatorRole.CIRCULATION_FAN,
        ActuatorRole.DEHUMIDIFIER,
        ActuatorRole.HUMIDIFIER,
        ActuatorRole.COOLER,
        ActuatorRole.HEATER,
    }
)


@dataclass(frozen=True, slots=True)
class CounterUpdateInput:
    """Non-context inputs for advancing deterministic ``PersistentCounters`` over one tick."""

    is_lights_on: bool
    light_level_pct: float
    exhaust_on: bool
    active_moisture_intervention: bool
    tending_active: bool
    ppfd_target_dim_pct: float | None
    climate_loop: ClimateLoopState = field(default_factory=ClimateLoopState)
    new_limit_binding_seconds: tuple[tuple[str, float], ...] = ()
    new_saturation_active_seconds: tuple[tuple[str, float], ...] = ()
    new_role_load: tuple[tuple[str, RoleLoadCounters], ...] | None = None
    unmet_flags: UnmetDemandFlags = field(default_factory=UnmetDemandFlags)


def _non_negative_finite(value: float) -> float:
    """Return ``value`` if finite and strictly positive, else ``0.0`` (normalizing ``-0.0``)."""
    return value if (math.isfinite(value) and value > 0.0) else 0.0


def _accumulate_non_negative(prev: float, delta: float, ndigits: int) -> float:
    """Add a finite positive ``delta`` to sanitized ``prev``, guarding float overflow."""
    base = _non_negative_finite(prev)
    if not math.isfinite(delta) or delta <= 0.0:
        return round(base, ndigits) + 0.0
    total = base + delta
    if not math.isfinite(total):
        return round(base, ndigits) + 0.0
    return round(total, ndigits) + 0.0


def _integrate_tick_dli(
    ctx: TickContext,
    inp: CounterUpdateInput,
    *,
    dt_seconds: float,
) -> float:
    """Integrate DLI for one tick, splitting partial ticks across lights-on and lights-off."""
    snapshot = ctx.snapshot
    prev_light_pct = ctx.current_light_pct
    base_dli = (
        0.0
        if (
            ctx.crossed_lights_on
            or snapshot.targets.lock_light_off
            or not math.isfinite(snapshot.targets.hours_on)
            or snapshot.targets.hours_on <= 0.0
        )
        else snapshot.counters.accumulated_dli_mol_m2_d
    )
    finite_prev_light_pct = (
        prev_light_pct if (prev_light_pct is not None and math.isfinite(prev_light_pct)) else None
    )
    was_lit_before_dark = (finite_prev_light_pct is not None and finite_prev_light_pct > 0.0) or (
        not ctx.light_actuators
        and snapshot.operating_mode.is_active_control
        and not snapshot.counters.thermal_shutoff_latched
    )
    if inp.is_lights_on:
        dli_dt_seconds = (
            min(dt_seconds, _non_negative_finite(ctx.elapsed_since_lights_on_s))
            if ctx.crossed_lights_on
            else dt_seconds
        )
        dli_is_lit = True
        dli_level_pct = inp.light_level_pct
    elif (
        not ctx.crossed_lights_on
        and was_lit_before_dark
        and ctx.elapsed_into_dark_s is not None
        and math.isfinite(ctx.elapsed_into_dark_s)
        and 0.0 < ctx.elapsed_into_dark_s < dt_seconds
    ):
        # Credit the lit fraction of a tick that straddled the lights-off boundary.
        dli_dt_seconds = dt_seconds - ctx.elapsed_into_dark_s
        dli_is_lit = True
        dli_level_pct = (
            finite_prev_light_pct
            if finite_prev_light_pct is not None
            else snapshot.targets.default_light_intensity_pct
        )
    else:
        dli_dt_seconds = dt_seconds
        dli_is_lit = False
        dli_level_pct = inp.light_level_pct

    return integrate_dli_step(
        base_dli,
        dt_seconds=dli_dt_seconds,
        is_lights_on=dli_is_lit,
        measured_ppfd_umol=snapshot.growbox.ppfd_umol,
        nominal_ppfd_umol=snapshot.config.nominal_ppfd_umol,
        dim_level_pct=dli_level_pct,
    )


def _resolve_sensor_group_bucket(group: Sequence[ActuatorStateSnapshot]) -> str:
    """Resolve the energy role bucket for one or more snapshots sharing a power sensor."""
    if any(act.power_sensor_shared for act in group):
        return "other"
    roles = {act.role for act in group}
    if len(roles) == 1:
        sole_role = next(iter(roles))
        return sole_role.value if sole_role in _TRACKED_ENERGY_ROLES else "other"
    active_roles = {act.role for act in group if act.is_on is True}
    if len(active_roles) == 1:
        active_role = next(iter(active_roles))
        return active_role.value if active_role in _TRACKED_ENERGY_ROLES else "other"
    return "other"


def _compute_delta_kwh_by_role(
    actuators: tuple[ActuatorStateSnapshot, ...],
    dt_hours: float,
) -> tuple[float, dict[str, float], bool]:
    """Integrate tick energy (kWh) overall and per role, deduplicating shared power sensors.

    Unavailable/non-finite power readings are skipped (never filled as 0). Shared multi-role
    power sensors are attributed to ``other`` so no single role is overstated; dual-role
    appliances sharing an unshared power sensor credit the solely active role (or ``other``
    when idle or ambiguous).
    """
    if not math.isfinite(dt_hours) or dt_hours <= 0.0:
        return 0.0, {}, False
    sensor_groups: dict[str, list[ActuatorStateSnapshot]] = {}
    unkeyed_actuators: list[ActuatorStateSnapshot] = []
    for act in actuators:
        if act.power_w is None or not math.isfinite(act.power_w):
            continue
        sensor_key = act.power_sensor_id.strip().lower() if act.power_sensor_id is not None else ""
        if sensor_key:
            sensor_groups.setdefault(sensor_key, []).append(act)
        else:
            unkeyed_actuators.append(act)

    total_watts = 0.0
    role_watts: dict[str, float] = {}
    any_valid_reading = bool(sensor_groups or unkeyed_actuators)

    for group in sensor_groups.values():
        first_power = group[0].power_w
        assert first_power is not None
        watts = max(0.0, first_power)
        total_watts += watts
        if watts > 0.0:
            bucket = _resolve_sensor_group_bucket(group)
            role_watts[bucket] = role_watts.get(bucket, 0.0) + watts

    for act in unkeyed_actuators:
        assert act.power_w is not None
        watts = max(0.0, act.power_w)
        total_watts += watts
        if watts > 0.0:
            bucket = (
                "other"
                if (act.power_sensor_shared or act.role not in _TRACKED_ENERGY_ROLES)
                else act.role.value
            )
            role_watts[bucket] = role_watts.get(bucket, 0.0) + watts

    total_kwh = (total_watts * dt_hours) / 1000.0
    safe_total_kwh = total_kwh if (math.isfinite(total_kwh) and total_kwh > 0.0) else 0.0
    role_kwh = {
        role: kwh
        for role, watts in role_watts.items()
        if math.isfinite(kwh := (watts * dt_hours) / 1000.0) and kwh > 0.0
    }
    return safe_total_kwh, role_kwh, any_valid_reading


def _merge_role_energy(
    prev_pairs: tuple[tuple[str, float], ...],
    delta_by_role: Mapping[str, float],
) -> tuple[tuple[str, float], ...]:
    if not delta_by_role:
        return prev_pairs
    merged = {k: float(v) for k, v in prev_pairs if k and math.isfinite(v) and v > 0.0}
    for role, dkwh in delta_by_role.items():
        merged[role] = _accumulate_non_negative(merged.get(role, 0.0), dkwh, 5)
    return tuple(sorted((k, v) for k, v in merged.items() if k and v > 0.0))


def _update_light_dim_curve(
    ctx: TickContext,
    inp: CounterUpdateInput,
    *,
    dt_seconds: float,
) -> tuple[tuple[tuple[int, float], ...], int | None, float]:
    """Learn (10% dim bucket -> EMA watts) after >= 5 min stable dedicated grow-light operation."""
    prev_energy = ctx.snapshot.counters.energy
    if not inp.is_lights_on or ctx.light_decision.thermal_shutoff_active:
        return prev_energy.light_dim_curve, None, 0.0
    prev_stable = min(
        DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
        _non_negative_finite(prev_energy.light_dim_stable_seconds),
    )
    # Hold in-progress dim stability across zero/non-positive event wakeups instead of resetting.
    if dt_seconds <= 0.0:
        return (
            prev_energy.light_dim_curve,
            prev_energy.light_dim_stable_bucket,
            round(prev_stable, 2) + 0.0,
        )

    dedicated_lights = [
        (min(100.0, act.level_pct), act.power_w)
        for act in ctx.light_actuators
        if act.is_on
        and not act.power_sensor_shared
        and act.power_w is not None
        and math.isfinite(act.power_w)
        and act.power_w > 0.0
        and act.level_pct is not None
        and math.isfinite(act.level_pct)
        and act.level_pct >= 5.0
    ]
    if not dedicated_lights:
        return prev_energy.light_dim_curve, None, 0.0

    observed_watts = sum(power for _, power in dedicated_lights)
    if not math.isfinite(observed_watts):
        return prev_energy.light_dim_curve, None, 0.0

    avg_level = sum(level for level, _ in dedicated_lights) / len(dedicated_lights)
    step = DEFAULT_LIGHT_DIM_CURVE_BUCKET_STEP_PCT
    bucket = max(step, min(100, int(round(avg_level / step) * step)))

    if prev_energy.light_dim_stable_bucket != bucket:
        return prev_energy.light_dim_curve, bucket, 0.0

    stable_s = min(DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS, prev_stable + dt_seconds)
    if stable_s < DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS:
        return prev_energy.light_dim_curve, bucket, round(stable_s, 2) + 0.0

    curve = {k: v for k, v in prev_energy.light_dim_curve if math.isfinite(v) and v > 0.0}
    prev_watts = curve.get(bucket)
    if prev_watts is not None:
        alpha = DEFAULT_LIGHT_DIM_CURVE_EMA_ALPHA
        updated_watts = round(prev_watts * (1.0 - alpha) + observed_watts * alpha, 2)
    else:
        updated_watts = round(observed_watts, 2)
    if updated_watts > 0.0:
        curve[bucket] = updated_watts
    return tuple(sorted(curve.items())), bucket, round(stable_s, 2) + 0.0


def _update_energy_counters(
    ctx: TickContext,
    inp: CounterUpdateInput,
    *,
    dt_seconds: float,
    dt_hours: float,
) -> EnergyCounters:
    """Advance run, lifetime, phase, per-role energy totals, and grow-light dim curve."""
    prev_energy = ctx.snapshot.counters.energy
    delta_kwh, role_delta_kwh, any_power_reading = _compute_delta_kwh_by_role(
        ctx.snapshot.actuators, dt_hours
    )
    energy_kwh = _accumulate_non_negative(prev_energy.energy_kwh_current_run, delta_kwh, 5)
    lifetime_kwh = _accumulate_non_negative(prev_energy.lifetime_energy_kwh, delta_kwh, 5)
    phase_energy_kwh = _accumulate_non_negative(prev_energy.phase_energy_kwh, delta_kwh, 5)
    # Only advance phase energy hours on ticks with valid power readings so unavailable sensor
    # gaps do not artificially depress the phase's kWh/day rate.
    phase_energy_hours = (
        _accumulate_non_negative(prev_energy.phase_energy_hours, dt_hours, 4)
        if (any_power_reading and dt_hours > 0.0)
        else _non_negative_finite(prev_energy.phase_energy_hours)
    )
    role_energy_kwh = _merge_role_energy(prev_energy.role_energy_kwh, role_delta_kwh)
    light_dim_curve, light_dim_bucket, light_dim_stable_s = _update_light_dim_curve(
        ctx, inp, dt_seconds=dt_seconds
    )
    return EnergyCounters(
        energy_kwh_current_run=energy_kwh,
        lifetime_energy_kwh=lifetime_kwh,
        phase_energy_kwh=phase_energy_kwh,
        phase_energy_hours=phase_energy_hours,
        role_energy_kwh=role_energy_kwh,
        light_dim_curve=light_dim_curve,
        light_dim_stable_bucket=light_dim_bucket,
        light_dim_stable_seconds=light_dim_stable_s,
    )


def drying_equilibrium_state(
    rh_pct: float | None,
    *,
    ready: bool,
    active_moisture_intervention: bool,
) -> DryingEquilibriumState:
    """Classify the Drying 60/60 equilibrium state (single source for engine and UI).

    Returns ``ready``, ``unavailable``, ``paused_intervention``, ``reset_high_rh``,
    ``holding`` or ``waiting_rh``.
    """
    if ready:
        return "ready"
    if rh_pct is None or not math.isfinite(rh_pct):
        return "unavailable"
    # High-RH breach (> 64%) always triggers an immediate hard reset even while exhaust/dehum runs.
    if rh_pct > DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT + DRYING_EQUILIBRIUM_RESET_MARGIN_PCT:
        return "reset_high_rh"
    if active_moisture_intervention:
        return "paused_intervention"
    if DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT <= rh_pct <= DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT:
        return "holding"
    return "waiting_rh"


def _update_drying_equilibrium(
    prev_eq_hours: float,
    prev_intervention_seconds: float,
    *,
    phase: GrowthPhase,
    grow_metrics: PsychrometricMetrics | None,
    active_moisture_intervention: bool,
    dt_seconds: float,
) -> tuple[float, float]:
    """Track passive 60/60 equilibrium hours with linear decay on brief interventions."""
    if phase is not GrowthPhase.DRYING:
        return 0.0, 0.0
    safe_eq = _non_negative_finite(prev_eq_hours)
    safe_int = _non_negative_finite(prev_intervention_seconds)
    state = drying_equilibrium_state(
        grow_metrics.relative_humidity_pct if grow_metrics is not None else None,
        ready=False,
        active_moisture_intervention=active_moisture_intervention,
    )
    if state == "unavailable":
        return safe_eq, safe_int
    if state == "reset_high_rh":
        return 0.0, 0.0
    if state == "paused_intervention":
        next_int_s, exceeded = advance_hysteresis_timer(
            safe_int,
            active=True,
            dt_seconds=dt_seconds,
            threshold_seconds=DEFAULT_DRYING_INTERVENTION_RESET_SECONDS,
            decay_rate=1.0,
        )
        if exceeded:
            return 0.0, 0.0
        return safe_eq, next_int_s
    # Decay intervention seconds linearly (1x) during calm ticks so periodic on/off
    # dehumidifier cycling still accumulates toward the 15-min reset instead of resetting on 1 tick.
    decayed_int_s, _ = advance_hysteresis_timer(
        safe_int,
        active=False,
        dt_seconds=dt_seconds,
        threshold_seconds=DEFAULT_DRYING_INTERVENTION_RESET_SECONDS,
        decay_rate=1.0,
    )
    if state == "holding":
        safe_dt = _non_negative_finite(dt_seconds)
        return _accumulate_non_negative(safe_eq, safe_dt / _SECONDS_PER_HOUR, 4), decayed_int_s
    return safe_eq, decayed_int_s


def _update_lamp_warmup_learning(
    ctx: TickContext,
    inp: CounterUpdateInput,
) -> tuple[float | None, float | None]:
    """Learn 30-min post-lights-on lamp warming rate via EMA for feed-forward hold."""
    snapshot = ctx.snapshot
    prev = snapshot.counters
    prev_rise = (
        min(DEFAULT_LAMP_WARMUP_MAX_RISE_C, _non_negative_finite(prev.lamp_warmup_rise_c))
        if (prev.lamp_warmup_rise_c is not None and math.isfinite(prev.lamp_warmup_rise_c))
        else None
    )
    prev_start = (
        prev.lights_on_start_temp_c
        if (prev.lights_on_start_temp_c is not None and math.isfinite(prev.lights_on_start_temp_c))
        else None
    )
    if not snapshot.targets.is_split_photoperiod or not ctx.photo_win.is_lights_on:
        return prev_rise, None
    t_tent = snapshot.growbox.temperature_c
    if t_tent is None or not math.isfinite(t_tent):
        return prev_rise, prev_start
    mins = ctx.photo_win.minutes_into_period
    light_actively_lit = (
        inp.is_lights_on
        and math.isfinite(inp.light_level_pct)
        and inp.light_level_pct > 0.0
        and not ctx.light_decision.thermal_shutoff_active
    )
    if 0.0 <= mins < 5.0 and (ctx.crossed_lights_on or prev_start is None):
        if light_actively_lit:
            return prev_rise, round(t_tent, 2) + 0.0
        # Clear any stale start temp if lights failed to turn on at the new lights-on boundary.
        return prev_rise, None
    if 25.0 <= mins <= 35.0 and prev_start is not None:
        if light_actively_lit:
            observed = max(
                0.0,
                min(DEFAULT_LAMP_WARMUP_MAX_RISE_C, t_tent - prev_start),
            )
            ema = observed if prev_rise is None else (0.7 * prev_rise + 0.3 * observed)
            return round(ema, 3) + 0.0, None
        return prev_rise, None
    if mins > 35.0:
        return prev_rise, None
    return prev_rise, prev_start


def evaluate_limited_actuators(
    commands: Sequence[ActuatorCommand],
    *,
    prev_binding_seconds: Sequence[tuple[str, float]],
    out_of_band_by_role: Mapping[str, bool],
    dt_seconds: float,
    managed_roles: frozenset[str],
) -> tuple[tuple[LimitedActuatorSummary, ...], tuple[tuple[str, float], ...]]:
    """Advance per-role limit-binding timers (10 min + 2x soft decay) and build summaries."""
    prev_map = dict(prev_binding_seconds)
    next_map = {
        k: v
        for k, v in prev_map.items()
        if k and k not in managed_roles and math.isfinite(v) and v > 0.0
    }
    cmds_by_role: dict[str, list[tuple[ActuatorCommand, LimitInfo]]] = {}
    for cmd in commands:
        role_key = cmd.role.value
        if role_key in managed_roles and (lim := cmd.limit) is not None:
            cmds_by_role.setdefault(role_key, []).append((cmd, lim))

    summaries: list[LimitedActuatorSummary] = []
    safe_dt = _non_negative_finite(dt_seconds)
    for role_key in sorted(managed_roles):
        role_cmds = cmds_by_role.get(role_key)
        prev_sec = min(
            DEFAULT_LIMIT_RELEVANCE_SECONDS,
            _non_negative_finite(prev_map.get(role_key, 0.0)),
        )
        if not role_cmds:
            # Decay smoothly at 2x speed on brief unbinding ticks instead of dropping to 0 immediately.
            if prev_sec > 0.0:
                decayed_sec, _ = advance_hysteresis_timer(
                    prev_sec,
                    active=False,
                    dt_seconds=safe_dt,
                    threshold_seconds=DEFAULT_LIMIT_RELEVANCE_SECONDS,
                    decay_rate=2.0,
                    cap_seconds=DEFAULT_LIMIT_RELEVANCE_SECONDS,
                )
                if decayed_sec > 0.0:
                    next_map[role_key] = decayed_sec
            continue
        any_safety_capped = any(lim.safety_purge_capped for _, lim in role_cmds)
        target_out_of_band = bool(out_of_band_by_role.get(role_key, False))
        if any_safety_capped:
            next_sec = DEFAULT_LIMIT_RELEVANCE_SECONDS
            reached = True
        else:
            next_sec, reached = advance_hysteresis_timer(
                prev_sec,
                active=target_out_of_band,
                dt_seconds=safe_dt,
                threshold_seconds=DEFAULT_LIMIT_RELEVANCE_SECONDS,
                decay_rate=2.0,
                cap_seconds=DEFAULT_LIMIT_RELEVANCE_SECONDS,
            )
        if next_sec > 0.0:
            next_map[role_key] = next_sec
        role_relevant = (
            any_safety_capped
            or reached
            or (
                prev_sec >= DEFAULT_LIMIT_RELEVANCE_SECONDS
                and next_sec >= DEFAULT_LIMIT_RELEVANCE_SECONDS * 0.5
            )
        )
        for cmd, lim in role_cmds:
            summaries.append(
                LimitedActuatorSummary(
                    role=cmd.role,
                    actuator_id=cmd.actuator_id,
                    kind=lim.kind,
                    unconstrained_pct=lim.unconstrained_pct,
                    applied_pct=lim.applied_pct,
                    relevant=role_relevant,
                    safety_purge_capped=lim.safety_purge_capped,
                    priority=cmd.priority,
                )
            )
    return tuple(summaries), tuple(sorted(next_map.items()))


def _update_stability_and_unmet(
    ctx: TickContext,
    inp: CounterUpdateInput,
    *,
    dt_seconds: float,
    dt_hours: float,
) -> tuple[StabilityBreakdown, float, float, float, UnmetDemandCounters]:
    """Compute stability breakdown, continuous-time EMA, run average accumulators, and unmet hours."""
    snapshot = ctx.snapshot
    prev = snapshot.counters
    breakdown = compute_stability_breakdown(
        snapshot,
        photo_is_day=ctx.photo_win.is_lights_on,
        grow_metrics=ctx.grow_metrics,
    )
    prev_stability = (
        min(100.0, max(0.0, prev.stability_score_ema))
        if math.isfinite(prev.stability_score_ema)
        else 100.0
    )
    instant = breakdown.instant_score
    valid_instant = instant if (instant is not None and math.isfinite(instant)) else None
    # Continuous-time EMA so fast event-driven wakeups do not over-weight instantaneous readings.
    if valid_instant is None or dt_seconds <= 0.0:
        stability = prev_stability + 0.0
    else:
        alpha = -math.expm1(-dt_seconds / _STABILITY_EMA_TAU_SECONDS)
        ema = prev_stability * (1.0 - alpha) + valid_instant * alpha
        stability = round(min(100.0, max(0.0, ema)), 2) + 0.0

    run_stab_sum = _non_negative_finite(prev.run_stability_sum_hours)
    run_stab_hours = _non_negative_finite(prev.run_stability_hours)
    unmet = prev.unmet_demand
    # Exclude tending/standby ticks so open-door maintenance does not skew run averages or demand.
    if not inp.tending_active and dt_hours > 0.0 and valid_instant is not None:
        run_stab_sum = _accumulate_non_negative(run_stab_sum, max(0.0, valid_instant) * dt_hours, 4)
        run_stab_hours = _accumulate_non_negative(run_stab_hours, dt_hours, 4)
        flags = inp.unmet_flags

        def _inc(cur: float, active: bool) -> float:
            return (
                _accumulate_non_negative(cur, dt_hours, 4) if active else _non_negative_finite(cur)
            )

        unmet = UnmetDemandCounters(
            observed_hours=_accumulate_non_negative(unmet.observed_hours, dt_hours, 4),
            unmet_dehumidify_hours=_inc(unmet.unmet_dehumidify_hours, flags.dehum),
            unmet_humidify_hours=_inc(unmet.unmet_humidify_hours, flags.hum),
            unmet_heating_hours=_inc(unmet.unmet_heating_hours, flags.heat),
            unmet_cooling_hours=_inc(unmet.unmet_cooling_hours, flags.cool),
            heat_humidity_conflict_hours=_inc(
                unmet.heat_humidity_conflict_hours, flags.heat_humidity_conflict
            ),
            user_capped_exhaust_hours=_inc(
                unmet.user_capped_exhaust_hours, flags.user_capped_exhaust
            ),
            user_capped_circulation_hours=_inc(
                unmet.user_capped_circulation_hours, flags.user_capped_circulation
            ),
            user_capped_light_hours=_inc(unmet.user_capped_light_hours, flags.user_capped_light),
            user_capped_lung_ventilation_hours=_non_negative_finite(
                unmet.user_capped_lung_ventilation_hours
            ),
            stratification_hours=_inc(unmet.stratification_hours, flags.stratified),
        )

    return breakdown, stability, run_stab_sum, run_stab_hours, unmet


def update_counters(
    ctx: TickContext,
    inp: CounterUpdateInput,
) -> tuple[PersistentCounters, StabilityBreakdown]:
    """Advance DLI, AKF wear, energy, drying equilibrium, stability EMA, and unmet demand."""
    snapshot = ctx.snapshot
    prev = snapshot.counters
    safe_dt_seconds = _non_negative_finite(ctx.dt_seconds)
    dt_hours = safe_dt_seconds / _SECONDS_PER_HOUR

    dli = _integrate_tick_dli(ctx, inp, dt_seconds=safe_dt_seconds)

    if snapshot.config.carbon_filter_installed and inp.exhaust_on and dt_hours > 0.0:
        rh = (
            ctx.grow_metrics.relative_humidity_pct
            if (
                ctx.grow_metrics is not None
                and math.isfinite(ctx.grow_metrics.relative_humidity_pct)
            )
            else 55.0
        )
        akf_wear = _accumulate_non_negative(
            prev.carbon_filter_wear_hours,
            dt_hours * carbon_filter_wear_multiplier(rh),
            4,
        )
    else:
        akf_wear = _non_negative_finite(prev.carbon_filter_wear_hours)

    updated_energy = _update_energy_counters(
        ctx, inp, dt_seconds=safe_dt_seconds, dt_hours=dt_hours
    )
    eq_hours, eq_int_seconds = _update_drying_equilibrium(
        prev.drying_equilibrium_hours,
        prev.drying_intervention_seconds,
        phase=snapshot.targets.phase,
        grow_metrics=ctx.grow_metrics,
        active_moisture_intervention=inp.active_moisture_intervention,
        dt_seconds=safe_dt_seconds,
    )
    lamp_warmup_rise_c, lights_on_start_temp_c = _update_lamp_warmup_learning(ctx, inp)
    breakdown, stability, run_stab_sum, run_stab_hours, unmet = _update_stability_and_unmet(
        ctx, inp, dt_seconds=safe_dt_seconds, dt_hours=dt_hours
    )

    return (
        replace(
            prev,
            accumulated_dli_mol_m2_d=dli,
            carbon_filter_wear_hours=akf_wear,
            drying_equilibrium_hours=eq_hours,
            drying_intervention_seconds=eq_int_seconds,
            lamp_warmup_rise_c=lamp_warmup_rise_c,
            lights_on_start_temp_c=lights_on_start_temp_c,
            last_door_open_utc=ctx.last_door_open,
            last_tick_utc=snapshot.now_utc,
            stability_score_ema=stability,
            run_stability_sum_hours=run_stab_sum,
            run_stability_hours=run_stab_hours,
            ppfd_target_dim_pct=inp.ppfd_target_dim_pct,
            thermal_shutoff_latched=ctx.light_decision.thermal_shutoff_active,
            limit_binding_seconds=inp.new_limit_binding_seconds,
            saturation_active_seconds=inp.new_saturation_active_seconds,
            role_load=prev.role_load if inp.new_role_load is None else inp.new_role_load,
            climate_loop=inp.climate_loop,
            energy=updated_energy,
            unmet_demand=unmet,
            lights_on_shift=ctx.updated_lights_on_shift,
        ),
        breakdown,
    )
