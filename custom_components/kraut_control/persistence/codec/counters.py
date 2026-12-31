"""Serialization and deserialization for ``PersistentCounters`` and sub-states."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import fields
from typing import Final

from ...coercion import is_finite_number, is_strict_int, opt_str
from ...const import (
    DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_DRYING_INTERVENTION_RESET_SECONDS,
    DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
    DEFAULT_LAMP_WARMUP_MAX_RISE_C,
    DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DEFAULT_LIMIT_RELEVANCE_SECONDS,
    DEFAULT_LUNG_COOL_MAX_OFFSET_C,
    DEFAULT_ROOM_TO_TENT_GAIN,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MAX_ROOM_TO_TENT_GAIN,
    MAX_VALID_TEMP_C,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_ROOM_TO_TENT_GAIN,
    MIN_VALID_TEMP_C,
)
from ...engine.models import (
    ActionHintState,
    ClimateLoopState,
    EnergyCounters,
    LightsOnShiftState,
    PersistentCounters,
    RoleLoadCounters,
    UnmetDemandCounters,
)
from .primitives import (
    bounded_float,
    dt_to_iso,
    finite_optional_round,
    iso_to_dt,
    non_negative_float,
    non_negative_int,
    optional_float,
    parse_hhmm,
    parse_str_dt_pairs,
    parse_str_float_pairs,
    parse_str_int_pairs,
    time_to_hhmm,
)

_ROLE_LOAD_FIELD_SPEC: Final[tuple[tuple[str, bool], ...]] = tuple(
    (f.name, type(f.default) is int) for f in fields(RoleLoadCounters)
)
_UNMET_DEMAND_FIELD_SPEC: Final[tuple[tuple[str, bool], ...]] = tuple(
    (f.name, type(f.default) is int) for f in fields(UnmetDemandCounters)
)


def _non_negative_round(value: object, ndigits: int) -> float:
    """Round a finite non-negative number to ``ndigits``, clamping negatives/non-finite to 0.0."""
    if not is_finite_number(value) or value <= 0.0:
        return 0.0
    return round(float(value), ndigits) + 0.0


def _optional_bounded_float(raw: object, low: float, high: float) -> float | None:
    """Parse an optional finite float clamped to ``[low, high]``, or ``None``."""
    val = optional_float(raw)
    return min(high, max(low, val)) if val is not None else None


def _positive_float_map(
    pairs: Sequence[tuple[str, float]],
    ndigits: int,
) -> dict[str, float]:
    """Serialize non-empty ``(key, value)`` pairs whose rounded finite float stays positive."""
    result: dict[str, float] = {}
    for key, value in pairs:
        if key and is_finite_number(value) and (rounded := round(float(value), ndigits)) > 0.0:
            result[key] = rounded
    return result


def _light_dim_curve_to_dict(curve: Sequence[tuple[int, float]]) -> dict[str, float]:
    """Serialize valid dimming-bucket wattage pairs (buckets 1..100, positive finite watts)."""
    result: dict[str, float] = {}
    for bucket, watts in curve:
        if (
            is_strict_int(bucket)
            and 1 <= bucket <= 100
            and is_finite_number(watts)
            and (rounded := round(float(watts), 2)) > 0.0
        ):
            result[str(bucket)] = rounded
    return result


def _counters_to_dict(
    obj: RoleLoadCounters | UnmetDemandCounters,
    spec: tuple[tuple[str, bool], ...],
) -> dict[str, int | float]:
    return {
        name: (
            non_negative_int(getattr(obj, name))
            if is_int
            else _non_negative_round(getattr(obj, name), 4)
        )
        for name, is_int in spec
    }


def _counters_from_dict[CountersT](
    factory: Callable[..., CountersT],
    raw: Mapping[str, object],
    spec: tuple[tuple[str, bool], ...],
) -> CountersT:
    return factory(
        **{
            name: non_negative_int(raw.get(name)) if is_int else non_negative_float(raw.get(name))
            for name, is_int in spec
        }
    )


def lights_on_shift_to_dict(
    shift: LightsOnShiftState | None,
) -> dict[str, str | int | None] | None:
    """Serialize an active ``LightsOnShiftState``."""
    if shift is None:
        return None
    total_steps = max(1, non_negative_int(shift.total_steps))
    completed_steps = min(total_steps, non_negative_int(shift.completed_steps))
    return {
        "start_time": time_to_hhmm(shift.start_time),
        "current_time": time_to_hhmm(shift.current_time),
        "target_time": time_to_hhmm(shift.target_time),
        "max_minutes_per_day": int(
            bounded_float(
                shift.max_minutes_per_day,
                DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
                MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
                MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
            )
        ),
        "step_direction": 1 if shift.step_direction >= 0 else -1,
        "next_step_at_utc": dt_to_iso(shift.next_step_at_utc),
        "total_steps": total_steps,
        "completed_steps": completed_steps,
    }


def lights_on_shift_from_dict(raw: object) -> LightsOnShiftState | None:
    """Deserialize an optional ``LightsOnShiftState``."""
    if not isinstance(raw, dict):
        return None
    start_t = parse_hhmm(raw.get("start_time"))
    current_t = parse_hhmm(raw.get("current_time"))
    target_t = parse_hhmm(raw.get("target_time"))
    if start_t is None or current_t is None or target_t is None:
        return None
    step_cap = int(
        bounded_float(
            raw.get("max_minutes_per_day"),
            DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
            MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
            MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
        )
    )
    raw_dir = optional_float(raw.get("step_direction"))
    direction = -1 if (raw_dir is not None and raw_dir < 0.0) else 1
    total_steps = max(1, non_negative_int(raw.get("total_steps")))
    completed_steps = min(total_steps, non_negative_int(raw.get("completed_steps")))
    return LightsOnShiftState(
        start_time=start_t,
        current_time=current_t,
        target_time=target_t,
        max_minutes_per_day=step_cap,
        step_direction=direction,
        next_step_at_utc=iso_to_dt(raw.get("next_step_at_utc")),
        total_steps=total_steps,
        completed_steps=completed_steps,
    )


def parse_role_energy_pairs(raw: object) -> tuple[tuple[str, float], ...]:
    """Parse per-role energy totals with positive-only filtering."""
    return parse_str_float_pairs(raw, ndigits=5, positive_only=True)


def parse_light_dim_curve(raw: object) -> tuple[tuple[int, float], ...]:
    """Parse integer dimming-bucket to wattage pairs."""
    if not isinstance(raw, dict):
        return ()
    parsed: dict[int, float] = {}
    for k, v in raw.items():
        if is_strict_int(k):
            bucket = k
        elif isinstance(k, str):
            try:
                bucket = int(k)
            except ValueError:
                continue
        else:
            continue
        if (
            1 <= bucket <= 100
            and (watts := optional_float(v)) is not None
            and (rounded_watts := round(watts, 2)) > 0.0
        ):
            parsed[bucket] = rounded_watts
    return tuple(sorted(parsed.items()))


def _climate_loop_to_dict(loop: ClimateLoopState) -> dict[str, bool | float | None]:
    return {
        "pi_integral_error": _non_negative_round(loop.pi_integral_error, 4),
        "exhaust_saturated_seconds": _non_negative_round(loop.exhaust_saturated_seconds, 2),
        "cooler_latched": bool(loop.cooler_latched),
        "heater_latched": bool(loop.heater_latched),
        "dehumidifier_latched": bool(loop.dehumidifier_latched),
        "humidifier_latched": bool(loop.humidifier_latched),
        "lung_cool_assist_latched": bool(loop.lung_cool_assist_latched),
        "lung_dehum_assist_latched": bool(loop.lung_dehum_assist_latched),
        "lung_cool_setpoint_offset_c": _non_negative_round(loop.lung_cool_setpoint_offset_c, 3),
        "room_to_tent_gain": round(
            bounded_float(
                loop.room_to_tent_gain,
                DEFAULT_ROOM_TO_TENT_GAIN,
                MIN_ROOM_TO_TENT_GAIN,
                MAX_ROOM_TO_TENT_GAIN,
            ),
            3,
        ),
        "lung_cool_baseline_room_temp_c": finite_optional_round(
            loop.lung_cool_baseline_room_temp_c, 2
        ),
        "lung_cool_baseline_tent_temp_c": finite_optional_round(
            loop.lung_cool_baseline_tent_temp_c, 2
        ),
        "lung_cool_no_benefit": bool(loop.lung_cool_no_benefit),
        "heat_limited_light_cut_pct": _non_negative_round(loop.heat_limited_light_cut_pct, 2),
        "mold_guard_latched": bool(loop.mold_guard_latched),
        "high_temp_override_latched": bool(loop.high_temp_override_latched),
        "circ_heat_boost_latched": bool(loop.circ_heat_boost_latched),
        "circ_rh_boost_latched": bool(loop.circ_rh_boost_latched),
        "circ_stratification_latched": bool(loop.circ_stratification_latched),
        "circ_anti_stagnation_latched": bool(loop.circ_anti_stagnation_latched),
        "room_mold_breach_latched": bool(loop.room_mold_breach_latched),
        "last_exhaust_pct": finite_optional_round(
            _optional_bounded_float(loop.last_exhaust_pct, 0.0, 100.0), 3
        ),
    }


def parse_climate_loop(raw: object) -> ClimateLoopState:
    """Deserialize ``ClimateLoopState`` with safe bounds."""
    if not isinstance(raw, dict):
        return ClimateLoopState()
    return ClimateLoopState(
        pi_integral_error=non_negative_float(raw.get("pi_integral_error")),
        exhaust_saturated_seconds=bounded_float(
            raw.get("exhaust_saturated_seconds"),
            0.0,
            0.0,
            DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
        ),
        cooler_latched=raw.get("cooler_latched") is True,
        heater_latched=raw.get("heater_latched") is True,
        dehumidifier_latched=raw.get("dehumidifier_latched") is True,
        humidifier_latched=raw.get("humidifier_latched") is True,
        lung_cool_assist_latched=raw.get("lung_cool_assist_latched") is True,
        lung_dehum_assist_latched=raw.get("lung_dehum_assist_latched") is True,
        lung_cool_setpoint_offset_c=bounded_float(
            raw.get("lung_cool_setpoint_offset_c"),
            0.0,
            0.0,
            DEFAULT_LUNG_COOL_MAX_OFFSET_C,
        ),
        room_to_tent_gain=bounded_float(
            raw.get("room_to_tent_gain"),
            DEFAULT_ROOM_TO_TENT_GAIN,
            MIN_ROOM_TO_TENT_GAIN,
            MAX_ROOM_TO_TENT_GAIN,
        ),
        lung_cool_baseline_room_temp_c=_optional_bounded_float(
            raw.get("lung_cool_baseline_room_temp_c"),
            MIN_VALID_TEMP_C,
            MAX_VALID_TEMP_C,
        ),
        lung_cool_baseline_tent_temp_c=_optional_bounded_float(
            raw.get("lung_cool_baseline_tent_temp_c"),
            MIN_VALID_TEMP_C,
            MAX_VALID_TEMP_C,
        ),
        lung_cool_no_benefit=raw.get("lung_cool_no_benefit") is True,
        heat_limited_light_cut_pct=bounded_float(
            raw.get("heat_limited_light_cut_pct"),
            0.0,
            0.0,
            MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        ),
        mold_guard_latched=raw.get("mold_guard_latched") is True,
        high_temp_override_latched=raw.get("high_temp_override_latched") is True,
        circ_heat_boost_latched=raw.get("circ_heat_boost_latched") is True,
        circ_rh_boost_latched=raw.get("circ_rh_boost_latched") is True,
        circ_stratification_latched=raw.get("circ_stratification_latched") is True,
        circ_anti_stagnation_latched=raw.get("circ_anti_stagnation_latched") is True,
        room_mold_breach_latched=raw.get("room_mold_breach_latched") is True,
        last_exhaust_pct=_optional_bounded_float(raw.get("last_exhaust_pct"), 0.0, 100.0),
    )


def _energy_counters_to_dict(energy: EnergyCounters) -> dict[str, object]:
    bucket = energy.light_dim_stable_bucket
    return {
        "energy_kwh_current_run": _non_negative_round(energy.energy_kwh_current_run, 5),
        "lifetime_energy_kwh": _non_negative_round(energy.lifetime_energy_kwh, 5),
        "phase_energy_kwh": _non_negative_round(energy.phase_energy_kwh, 5),
        "phase_energy_hours": _non_negative_round(energy.phase_energy_hours, 4),
        "role_energy_kwh": _positive_float_map(energy.role_energy_kwh, 5),
        "light_dim_curve": _light_dim_curve_to_dict(energy.light_dim_curve),
        "light_dim_stable_bucket": (
            bucket if (is_strict_int(bucket) and 1 <= bucket <= 100) else None
        ),
        "light_dim_stable_seconds": _non_negative_round(energy.light_dim_stable_seconds, 2),
    }


def parse_energy_counters(raw: object) -> EnergyCounters:
    """Deserialize ``EnergyCounters`` with bounded dimming telemetry."""
    if not isinstance(raw, dict):
        return EnergyCounters()
    raw_stable_bucket = optional_float(raw.get("light_dim_stable_bucket"))
    stable_bucket = (
        int(raw_stable_bucket)
        if raw_stable_bucket is not None and 1.0 <= raw_stable_bucket <= 100.0
        else None
    )
    return EnergyCounters(
        energy_kwh_current_run=non_negative_float(raw.get("energy_kwh_current_run")),
        lifetime_energy_kwh=non_negative_float(raw.get("lifetime_energy_kwh")),
        phase_energy_kwh=non_negative_float(raw.get("phase_energy_kwh")),
        phase_energy_hours=non_negative_float(raw.get("phase_energy_hours")),
        role_energy_kwh=parse_role_energy_pairs(raw.get("role_energy_kwh")),
        light_dim_curve=parse_light_dim_curve(raw.get("light_dim_curve")),
        light_dim_stable_bucket=stable_bucket,
        light_dim_stable_seconds=bounded_float(
            raw.get("light_dim_stable_seconds"),
            0.0,
            0.0,
            DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
        ),
    )


def _action_hint_state_to_dict(hints: ActionHintState) -> dict[str, object]:
    return {
        "pending_seconds": _positive_float_map(hints.pending_seconds, 2),
        "snoozed_until": {code: dt_to_iso(until) for code, until in hints.snoozed_until if code},
        "dismissed_codes": [code for code in hints.dismissed_codes if code],
        "active_since": {code: dt_to_iso(since) for code, since in hints.active_since if code},
        "baseline_error": {
            code: _non_negative_round(err, 3)
            for code, err in hints.baseline_error
            if code and is_finite_number(err)
        },
        "counts": {
            code: cnt for code, cnt in hints.counts if code and is_strict_int(cnt) and cnt > 0
        },
    }


def parse_action_hint_state(raw: object) -> ActionHintState:
    """Deserialize ``ActionHintState`` timers, snoozes, dismissals, and counters."""
    if not isinstance(raw, dict):
        return ActionHintState()
    raw_hint_dismissed = raw.get("dismissed_codes")
    hint_dismissed: tuple[str, ...] = (
        tuple(sorted({c for item in raw_hint_dismissed if (c := opt_str(item)) is not None}))
        if isinstance(raw_hint_dismissed, list)
        else ()
    )
    return ActionHintState(
        pending_seconds=parse_str_float_pairs(
            raw.get("pending_seconds"),
            ndigits=2,
            max_val=DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
            positive_only=True,
        ),
        snoozed_until=parse_str_dt_pairs(raw.get("snoozed_until")),
        dismissed_codes=hint_dismissed,
        active_since=parse_str_dt_pairs(raw.get("active_since")),
        baseline_error=parse_str_float_pairs(raw.get("baseline_error"), ndigits=3),
        counts=parse_str_int_pairs(raw.get("counts")),
    )


def persistent_counters_to_dict(counters: PersistentCounters) -> dict[str, object]:
    """Serialize ``PersistentCounters`` into a nested JSON-compatible dictionary."""
    return {
        "run_started_at": dt_to_iso(counters.run_started_at),
        "phase_started_at": dt_to_iso(counters.phase_started_at),
        "accumulated_dli_mol_m2_d": _non_negative_round(counters.accumulated_dli_mol_m2_d, 4),
        "daily_irrigation_seconds": {
            zone_id: _non_negative_round(seconds, 3)
            for zone_id, seconds in counters.daily_irrigation_seconds
            if zone_id
        },
        "carbon_filter_wear_hours": _non_negative_round(counters.carbon_filter_wear_hours, 4),
        "drying_equilibrium_hours": _non_negative_round(counters.drying_equilibrium_hours, 4),
        "drying_intervention_seconds": _non_negative_round(counters.drying_intervention_seconds, 2),
        "lamp_warmup_rise_c": finite_optional_round(counters.lamp_warmup_rise_c, 3),
        "lights_on_start_temp_c": finite_optional_round(counters.lights_on_start_temp_c, 2),
        "last_door_open_utc": dt_to_iso(counters.last_door_open_utc),
        "last_tick_utc": dt_to_iso(counters.last_tick_utc),
        "stability_score_ema": round(
            bounded_float(counters.stability_score_ema, 100.0, 0.0, 100.0), 2
        ),
        "run_stability_sum_hours": _non_negative_round(counters.run_stability_sum_hours, 4),
        "run_stability_hours": _non_negative_round(counters.run_stability_hours, 4),
        "ppfd_target_dim_pct": finite_optional_round(counters.ppfd_target_dim_pct, 2),
        "thermal_shutoff_latched": bool(counters.thermal_shutoff_latched),
        "limit_binding_seconds": _positive_float_map(counters.limit_binding_seconds, 2),
        "saturation_active_seconds": _positive_float_map(counters.saturation_active_seconds, 2),
        "role_load": {
            role_key: _counters_to_dict(rl, _ROLE_LOAD_FIELD_SPEC)
            for role_key, rl in counters.role_load
            if role_key
        },
        "lights_on_shift": lights_on_shift_to_dict(counters.lights_on_shift),
        "climate_loop": _climate_loop_to_dict(counters.climate_loop),
        "energy": _energy_counters_to_dict(counters.energy),
        "action_hints": _action_hint_state_to_dict(counters.action_hints),
        "unmet_demand": _counters_to_dict(counters.unmet_demand, _UNMET_DEMAND_FIELD_SPEC),
    }


def parse_persistent_counters(raw: object) -> PersistentCounters:
    """Deserialize ``PersistentCounters`` from stored JSON."""
    if not isinstance(raw, dict):
        return PersistentCounters()
    irrig_pairs = parse_str_float_pairs(raw.get("daily_irrigation_seconds"))
    # Clamp floor to 1% so a persisted 0% cannot lock the PPFD closed-loop dimmer off.
    ppfd_dim = _optional_bounded_float(raw.get("ppfd_target_dim_pct"), 1.0, 100.0)
    lamp_warmup_rise = _optional_bounded_float(
        raw.get("lamp_warmup_rise_c"), 0.0, DEFAULT_LAMP_WARMUP_MAX_RISE_C
    )
    lights_on_start_temp = _optional_bounded_float(
        raw.get("lights_on_start_temp_c"), MIN_VALID_TEMP_C, MAX_VALID_TEMP_C
    )
    limit_sec_pairs = parse_str_float_pairs(
        raw.get("limit_binding_seconds"),
        ndigits=2,
        max_val=DEFAULT_LIMIT_RELEVANCE_SECONDS,
        positive_only=True,
    )
    sat_sec_pairs = parse_str_float_pairs(
        raw.get("saturation_active_seconds"),
        ndigits=2,
        max_val=DEFAULT_APPLIANCE_SATURATION_SECONDS,
        positive_only=True,
    )

    raw_role_load = raw.get("role_load")
    role_load_pairs: tuple[tuple[str, RoleLoadCounters], ...] = (
        tuple(
            sorted(
                (
                    (k, _counters_from_dict(RoleLoadCounters, v, _ROLE_LOAD_FIELD_SPEC))
                    for k, v in raw_role_load.items()
                    if isinstance(k, str) and k and isinstance(v, dict)
                ),
                key=lambda item: item[0],
            )
        )
        if isinstance(raw_role_load, dict)
        else ()
    )

    raw_unmet = raw.get("unmet_demand")
    unmet = (
        _counters_from_dict(UnmetDemandCounters, raw_unmet, _UNMET_DEMAND_FIELD_SPEC)
        if isinstance(raw_unmet, dict)
        else UnmetDemandCounters()
    )

    return PersistentCounters(
        run_started_at=iso_to_dt(raw.get("run_started_at")),
        phase_started_at=iso_to_dt(raw.get("phase_started_at")),
        accumulated_dli_mol_m2_d=non_negative_float(raw.get("accumulated_dli_mol_m2_d")),
        daily_irrigation_seconds=irrig_pairs,
        carbon_filter_wear_hours=non_negative_float(raw.get("carbon_filter_wear_hours")),
        drying_equilibrium_hours=non_negative_float(raw.get("drying_equilibrium_hours")),
        drying_intervention_seconds=bounded_float(
            raw.get("drying_intervention_seconds"),
            0.0,
            0.0,
            DEFAULT_DRYING_INTERVENTION_RESET_SECONDS,
        ),
        lamp_warmup_rise_c=lamp_warmup_rise,
        lights_on_start_temp_c=lights_on_start_temp,
        last_door_open_utc=iso_to_dt(raw.get("last_door_open_utc")),
        last_tick_utc=iso_to_dt(raw.get("last_tick_utc")),
        stability_score_ema=bounded_float(raw.get("stability_score_ema"), 100.0, 0.0, 100.0),
        run_stability_sum_hours=non_negative_float(raw.get("run_stability_sum_hours")),
        run_stability_hours=non_negative_float(raw.get("run_stability_hours")),
        ppfd_target_dim_pct=ppfd_dim,
        thermal_shutoff_latched=raw.get("thermal_shutoff_latched") is True,
        limit_binding_seconds=limit_sec_pairs,
        saturation_active_seconds=sat_sec_pairs,
        role_load=role_load_pairs,
        lights_on_shift=lights_on_shift_from_dict(raw.get("lights_on_shift")),
        climate_loop=parse_climate_loop(raw.get("climate_loop")),
        energy=parse_energy_counters(raw.get("energy")),
        action_hints=parse_action_hint_state(raw.get("action_hints")),
        unmet_demand=unmet,
    )
