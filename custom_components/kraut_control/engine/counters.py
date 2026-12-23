"""Pure deterministic counter integrators, equilibrium tracking, and limit timers."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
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
    PersistentCounters,
    PsychrometricMetrics,
    RoleLoadCounters,
    StabilityBreakdown,
    TickSnapshot,
    UnmetDemandCounters,
    UnmetDemandFlags,
    is_standby_tick,
)
from .photoperiod import integrate_dli_step
from .psychrometrics import carbon_filter_wear_multiplier
from .tick_status import by_role, compute_stability_breakdown
from .timers import advance_hysteresis_timer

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
    """Inputs for advancing deterministic ``PersistentCounters`` over one tick."""

    dt_seconds: float
    crossed_lights_on: bool
    elapsed_since_lights_on_s: float
    elapsed_into_dark_s: float | None
    prev_light_level_pct: float | None
    is_lights_on: bool
    photo_is_day: bool
    light_level_pct: float
    grow_metrics: PsychrometricMetrics | None
    exhaust_on: bool
    active_moisture_intervention: bool
    tending_active: bool
    last_door_open: datetime | None
    ppfd_target_dim_pct: float | None
    thermal_shutoff_latched: bool
    climate_loop: ClimateLoopState = field(default_factory=ClimateLoopState)
    minutes_into_period: float = 0.0
    new_limit_binding_seconds: tuple[tuple[str, float], ...] = ()
    new_saturation_active_seconds: tuple[tuple[str, float], ...] = ()
    new_role_load: tuple[tuple[str, RoleLoadCounters], ...] | None = None
    unmet_flags: UnmetDemandFlags = field(default_factory=UnmetDemandFlags)


def _integrate_tick_dli(snapshot: TickSnapshot, inp: CounterUpdateInput) -> float:
    """Integrate DLI for one tick, splitting partial ticks across lights-on and lights-off."""
    base_dli = (
        0.0
        if (
            inp.crossed_lights_on
            or snapshot.targets.lock_light_off
            or snapshot.targets.hours_on <= 0.0
        )
        else snapshot.counters.accumulated_dli_mol_m2_d
    )
    was_lit_before_dark = (
        inp.prev_light_level_pct is not None and inp.prev_light_level_pct > 0.0
    ) or (
        not by_role(snapshot.actuators, ActuatorRole.GROW_LIGHT)
        and snapshot.operating_mode.is_active_control
        and not snapshot.counters.thermal_shutoff_latched
    )
    if inp.is_lights_on:
        dli_dt_seconds = (
            min(inp.dt_seconds, inp.elapsed_since_lights_on_s)
            if inp.crossed_lights_on
            else inp.dt_seconds
        )
        dli_is_lit = True
        dli_level_pct = inp.light_level_pct
    elif (
        not inp.crossed_lights_on
        and was_lit_before_dark
        and inp.elapsed_into_dark_s is not None
        and 0.0 < inp.elapsed_into_dark_s < inp.dt_seconds
    ):
        # Credit the lit fraction of a tick that straddled the lights-off boundary.
        dli_dt_seconds = inp.dt_seconds - inp.elapsed_into_dark_s
        dli_is_lit = True
        dli_level_pct = (
            inp.prev_light_level_pct
            if inp.prev_light_level_pct is not None
            else snapshot.targets.default_light_intensity_pct
        )
    else:
        dli_dt_seconds = inp.dt_seconds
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


def _compute_delta_kwh_by_role(
    actuators: tuple[ActuatorStateSnapshot, ...],
    dt_hours: float,
) -> tuple[float, dict[str, float], bool]:
    """Integrate tick energy (kWh) overall and per role, deduplicating shared power sensors.

    Unavailable/non-finite power readings are skipped (never filled as 0). Shared multi-role
    power sensors are attributed to ``other`` so no single role is overstated.
    """
    seen_power_sensors: set[str] = set()
    total_watts = 0.0
    role_watts: dict[str, float] = {}
    any_valid_reading = False
    for act in actuators:
        if act.power_w is None or not math.isfinite(act.power_w):
            continue
        if act.power_sensor_id is not None:
            if act.power_sensor_id in seen_power_sensors:
                continue
            seen_power_sensors.add(act.power_sensor_id)
        any_valid_reading = True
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
    role_kwh = {role: (watts * dt_hours) / 1000.0 for role, watts in role_watts.items()}
    return total_kwh, role_kwh, any_valid_reading


def _merge_role_energy(
    prev_pairs: tuple[tuple[str, float], ...],
    delta_by_role: Mapping[str, float],
) -> tuple[tuple[str, float], ...]:
    if not delta_by_role:
        return prev_pairs
    merged = {k: max(0.0, float(v)) for k, v in prev_pairs if k and v > 0.0}
    for role, dkwh in delta_by_role.items():
        if dkwh > 0.0 and math.isfinite(dkwh):
            merged[role] = round(merged.get(role, 0.0) + dkwh, 5)
    return tuple(sorted((k, v) for k, v in merged.items() if v > 0.0))


def _update_light_dim_curve(
    snapshot: TickSnapshot,
    inp: CounterUpdateInput,
) -> tuple[tuple[tuple[int, float], ...], int | None, float]:
    """Learn (10% dim bucket -> EMA watts) after >= 5 min stable dedicated grow-light operation."""
    prev_energy = snapshot.counters.energy
    if not inp.is_lights_on or inp.thermal_shutoff_latched or inp.dt_seconds <= 0.0:
        return prev_energy.light_dim_curve, None, 0.0

    dedicated_lights = [
        act
        for act in snapshot.actuators
        if act.role is ActuatorRole.GROW_LIGHT
        and act.is_on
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

    avg_level = sum(float(a.level_pct) for a in dedicated_lights if a.level_pct is not None) / len(
        dedicated_lights
    )
    step = DEFAULT_LIGHT_DIM_CURVE_BUCKET_STEP_PCT
    bucket = max(step, min(100, int(round(avg_level / step) * step)))
    observed_watts = sum(float(a.power_w) for a in dedicated_lights if a.power_w is not None)

    if prev_energy.light_dim_stable_bucket != bucket:
        return prev_energy.light_dim_curve, bucket, 0.0

    stable_s = min(
        DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
        max(0.0, prev_energy.light_dim_stable_seconds) + inp.dt_seconds,
    )
    if stable_s < DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS:
        return prev_energy.light_dim_curve, bucket, round(stable_s, 2)

    curve = dict(prev_energy.light_dim_curve)
    if bucket in curve:
        alpha = DEFAULT_LIGHT_DIM_CURVE_EMA_ALPHA
        curve[bucket] = round(curve[bucket] * (1.0 - alpha) + observed_watts * alpha, 2)
    else:
        curve[bucket] = round(observed_watts, 2)
    return tuple(sorted(curve.items())), bucket, round(stable_s, 2)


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
    if rh_pct is None:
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
    if grow_metrics is None:
        return prev_eq_hours, prev_intervention_seconds
    state = drying_equilibrium_state(
        grow_metrics.relative_humidity_pct,
        ready=False,
        active_moisture_intervention=active_moisture_intervention,
    )
    if state == "reset_high_rh":
        return 0.0, 0.0
    if state == "paused_intervention":
        next_int_s, exceeded = advance_hysteresis_timer(
            prev_intervention_seconds,
            active=True,
            dt_seconds=dt_seconds,
            threshold_seconds=DEFAULT_DRYING_INTERVENTION_RESET_SECONDS,
            decay_rate=1.0,
        )
        if exceeded:
            return 0.0, 0.0
        return prev_eq_hours, next_int_s
    # Decay intervention seconds linearly (1x) during calm ticks so periodic on/off
    # dehumidifier cycling still accumulates toward the 15-min reset instead of resetting on 1 tick.
    decayed_int_s, _ = advance_hysteresis_timer(
        prev_intervention_seconds,
        active=False,
        dt_seconds=dt_seconds,
        threshold_seconds=DEFAULT_DRYING_INTERVENTION_RESET_SECONDS,
        decay_rate=1.0,
    )
    if state == "holding":
        safe_dt = max(0.0, dt_seconds) if math.isfinite(dt_seconds) else 0.0
        return round(prev_eq_hours + (safe_dt / _SECONDS_PER_HOUR), 4), decayed_int_s
    return prev_eq_hours, decayed_int_s


def _update_lamp_warmup_learning(
    snapshot: TickSnapshot,
    inp: CounterUpdateInput,
) -> tuple[float | None, float | None]:
    """Learn 30-min post-lights-on lamp warming rate via EMA for feed-forward hold."""
    prev = snapshot.counters
    targets = snapshot.targets
    has_split = not targets.lock_light_off and 0.0 < targets.hours_on < 24.0
    if not has_split or not inp.photo_is_day:
        return prev.lamp_warmup_rise_c, None
    t_tent = snapshot.growbox.temperature_c
    if t_tent is None or not math.isfinite(t_tent):
        return prev.lamp_warmup_rise_c, prev.lights_on_start_temp_c
    mins = inp.minutes_into_period
    if mins < 5.0 and (inp.crossed_lights_on or prev.lights_on_start_temp_c is None):
        if inp.is_lights_on and inp.light_level_pct > 0.0 and not inp.thermal_shutoff_latched:
            return prev.lamp_warmup_rise_c, round(t_tent, 2)
        return prev.lamp_warmup_rise_c, prev.lights_on_start_temp_c
    if 25.0 <= mins <= 35.0 and prev.lights_on_start_temp_c is not None:
        if inp.is_lights_on and not inp.thermal_shutoff_latched:
            observed = max(
                0.0,
                min(DEFAULT_LAMP_WARMUP_MAX_RISE_C, t_tent - prev.lights_on_start_temp_c),
            )
            ema = (
                observed
                if prev.lamp_warmup_rise_c is None
                else (0.7 * prev.lamp_warmup_rise_c + 0.3 * observed)
            )
            return round(ema, 3), None
        return prev.lamp_warmup_rise_c, None
    if mins > 35.0:
        return prev.lamp_warmup_rise_c, None
    return prev.lamp_warmup_rise_c, prev.lights_on_start_temp_c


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
    next_map = {k: v for k, v in prev_map.items() if k not in managed_roles and v > 0.0}
    cmds_by_role: dict[str, list[ActuatorCommand]] = {}
    for cmd in commands:
        role_key = cmd.role.value
        if role_key in managed_roles and cmd.limit is not None:
            cmds_by_role.setdefault(role_key, []).append(cmd)

    summaries: list[LimitedActuatorSummary] = []
    safe_dt = max(0.0, dt_seconds)
    for role_key in sorted(managed_roles):
        role_cmds = cmds_by_role.get(role_key)
        prev_sec = max(0.0, prev_map.get(role_key, 0.0))
        if not role_cmds:
            # Decay smoothly at 2x speed on brief unbinding ticks instead of dropping to 0 immediately.
            if prev_sec > 0.0:
                decayed_sec, _ = advance_hysteresis_timer(
                    prev_sec,
                    active=False,
                    dt_seconds=safe_dt,
                    threshold_seconds=DEFAULT_LIMIT_RELEVANCE_SECONDS,
                    decay_rate=2.0,
                )
                if decayed_sec > 0.0:
                    next_map[role_key] = decayed_sec
            continue
        any_safety_capped = any(
            cmd.limit is not None and cmd.limit.safety_purge_capped for cmd in role_cmds
        )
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
        for cmd in role_cmds:
            lim = cmd.limit
            if lim is None:
                continue
            summaries.append(
                LimitedActuatorSummary(
                    role=cmd.role,
                    actuator_id=cmd.actuator_id,
                    kind=lim.kind,
                    unconstrained_pct=lim.unconstrained_pct,
                    applied_pct=lim.applied_pct,
                    relevant=lim.safety_purge_capped or role_relevant,
                    safety_purge_capped=lim.safety_purge_capped,
                    priority=cmd.priority,
                )
            )
    return tuple(summaries), tuple(sorted(next_map.items()))


def update_counters(
    snapshot: TickSnapshot,
    inp: CounterUpdateInput,
) -> tuple[PersistentCounters, StabilityBreakdown]:
    """Advance DLI, AKF wear, energy, drying equilibrium, stability EMA, and unmet demand."""
    prev = snapshot.counters
    dt_hours = inp.dt_seconds / _SECONDS_PER_HOUR

    dli = _integrate_tick_dli(snapshot, inp)

    akf_wear = prev.carbon_filter_wear_hours
    if snapshot.config.carbon_filter_installed and inp.exhaust_on and dt_hours > 0.0:
        rh = inp.grow_metrics.relative_humidity_pct if inp.grow_metrics is not None else 55.0
        akf_wear = round(akf_wear + dt_hours * carbon_filter_wear_multiplier(rh), 4)

    prev_energy = prev.energy
    delta_kwh, role_delta_kwh, any_power_reading = _compute_delta_kwh_by_role(
        snapshot.actuators, dt_hours
    )
    energy_kwh = round(prev_energy.energy_kwh_current_run + delta_kwh, 5)
    lifetime_kwh = round(prev_energy.lifetime_energy_kwh + delta_kwh, 5)
    phase_energy_kwh = round(prev_energy.phase_energy_kwh + delta_kwh, 5)
    # Only advance phase energy hours on ticks with valid power readings so unavailable sensor
    # gaps do not artificially depress the phase's kWh/day rate.
    phase_energy_hours = (
        round(prev_energy.phase_energy_hours + dt_hours, 4)
        if (any_power_reading and dt_hours > 0.0)
        else prev_energy.phase_energy_hours
    )
    role_energy_kwh = _merge_role_energy(prev_energy.role_energy_kwh, role_delta_kwh)
    light_dim_curve, light_dim_bucket, light_dim_stable_s = _update_light_dim_curve(snapshot, inp)
    updated_energy = EnergyCounters(
        energy_kwh_current_run=energy_kwh,
        lifetime_energy_kwh=lifetime_kwh,
        phase_energy_kwh=phase_energy_kwh,
        phase_energy_hours=phase_energy_hours,
        role_energy_kwh=role_energy_kwh,
        light_dim_curve=light_dim_curve,
        light_dim_stable_bucket=light_dim_bucket,
        light_dim_stable_seconds=light_dim_stable_s,
    )

    eq_hours, eq_int_seconds = _update_drying_equilibrium(
        prev.drying_equilibrium_hours,
        prev.drying_intervention_seconds,
        phase=snapshot.targets.phase,
        grow_metrics=inp.grow_metrics,
        active_moisture_intervention=inp.active_moisture_intervention,
        dt_seconds=inp.dt_seconds,
    )
    lamp_warmup_rise_c, lights_on_start_temp_c = _update_lamp_warmup_learning(snapshot, inp)

    breakdown = compute_stability_breakdown(
        snapshot,
        photo_is_day=inp.photo_is_day,
        grow_metrics=inp.grow_metrics,
    )
    # Continuous-time EMA so fast event-driven wakeups do not over-weight instantaneous readings.
    if (
        breakdown.instant_score is None
        or not math.isfinite(inp.dt_seconds)
        or inp.dt_seconds <= 0.0
    ):
        stability = prev.stability_score_ema
    else:
        alpha = 1.0 - math.exp(-inp.dt_seconds / _STABILITY_EMA_TAU_SECONDS)
        stability = round(
            prev.stability_score_ema * (1.0 - alpha) + breakdown.instant_score * alpha,
            2,
        )

    run_stab_sum = prev.run_stability_sum_hours
    run_stab_hours = prev.run_stability_hours
    unmet = prev.unmet_demand
    # Exclude tending/standby ticks so open-door maintenance does not skew run averages or demand.
    if not inp.tending_active and dt_hours > 0.0 and breakdown.instant_score is not None:
        run_stab_sum = round(run_stab_sum + breakdown.instant_score * dt_hours, 4)
        run_stab_hours = round(run_stab_hours + dt_hours, 4)
        if not is_standby_tick(snapshot.operating_mode, snapshot.targets.phase):
            flags = inp.unmet_flags
            unmet = UnmetDemandCounters(
                observed_hours=round(unmet.observed_hours + dt_hours, 4),
                unmet_dehumidify_hours=round(
                    unmet.unmet_dehumidify_hours + (dt_hours if flags.dehum else 0.0), 4
                ),
                unmet_humidify_hours=round(
                    unmet.unmet_humidify_hours + (dt_hours if flags.hum else 0.0), 4
                ),
                unmet_heating_hours=round(
                    unmet.unmet_heating_hours + (dt_hours if flags.heat else 0.0), 4
                ),
                unmet_cooling_hours=round(
                    unmet.unmet_cooling_hours + (dt_hours if flags.cool else 0.0), 4
                ),
                heat_humidity_conflict_hours=round(
                    unmet.heat_humidity_conflict_hours
                    + (dt_hours if flags.heat_humidity_conflict else 0.0),
                    4,
                ),
                user_capped_exhaust_hours=round(
                    unmet.user_capped_exhaust_hours
                    + (dt_hours if flags.user_capped_exhaust else 0.0),
                    4,
                ),
                user_capped_circulation_hours=round(
                    unmet.user_capped_circulation_hours
                    + (dt_hours if flags.user_capped_circulation else 0.0),
                    4,
                ),
                user_capped_light_hours=round(
                    unmet.user_capped_light_hours + (dt_hours if flags.user_capped_light else 0.0),
                    4,
                ),
                user_capped_lung_ventilation_hours=unmet.user_capped_lung_ventilation_hours,
                stratification_hours=round(
                    unmet.stratification_hours + (dt_hours if flags.stratified else 0.0),
                    4,
                ),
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
            last_door_open_utc=inp.last_door_open,
            last_tick_utc=snapshot.now_utc,
            stability_score_ema=stability,
            run_stability_sum_hours=run_stab_sum,
            run_stability_hours=run_stab_hours,
            ppfd_target_dim_pct=inp.ppfd_target_dim_pct,
            thermal_shutoff_latched=inp.thermal_shutoff_latched,
            limit_binding_seconds=inp.new_limit_binding_seconds,
            saturation_active_seconds=inp.new_saturation_active_seconds,
            role_load=prev.role_load if inp.new_role_load is None else inp.new_role_load,
            climate_loop=inp.climate_loop,
            energy=updated_energy,
            unmet_demand=unmet,
        ),
        breakdown,
    )
