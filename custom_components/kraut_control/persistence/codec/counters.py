"""Serialization and deserialization for ``PersistentCounters`` and sub-states."""

from __future__ import annotations

import math
from typing import Any

from ...coercion import opt_str
from ...const import (
    DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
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
    finite_round,
    iso_to_dt,
    non_negative_float,
    non_negative_int,
    optional_float,
    parse_hhmm,
    parse_str_dt_pairs,
    parse_str_float_pairs,
    parse_str_int_pairs,
    signed_float,
    time_to_hhmm,
)


def lights_on_shift_to_dict(shift: LightsOnShiftState | None) -> dict[str, Any] | None:
    """Serialize an active ``LightsOnShiftState``."""
    if shift is None:
        return None
    return {
        "start_time": time_to_hhmm(shift.start_time),
        "current_time": time_to_hhmm(shift.current_time),
        "target_time": time_to_hhmm(shift.target_time),
        "max_minutes_per_day": max(
            MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
            min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, int(shift.max_minutes_per_day)),
        ),
        "step_direction": 1 if shift.step_direction >= 0 else -1,
        "next_step_at_utc": dt_to_iso(shift.next_step_at_utc),
        "total_steps": max(1, int(shift.total_steps)),
        "completed_steps": max(0, int(shift.completed_steps)),
    }


def lights_on_shift_from_dict(raw: Any) -> LightsOnShiftState | None:
    """Deserialize an optional ``LightsOnShiftState``."""
    if not isinstance(raw, dict):
        return None
    start_t = parse_hhmm(raw.get("start_time"))
    current_t = parse_hhmm(raw.get("current_time"))
    target_t = parse_hhmm(raw.get("target_time"))
    if start_t is None or current_t is None or target_t is None:
        return None
    raw_step = raw.get("max_minutes_per_day")
    step_cap = (
        max(
            MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
            min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, int(raw_step)),
        )
        if isinstance(raw_step, (int, float))
        and not isinstance(raw_step, bool)
        and math.isfinite(raw_step)
        else DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES
    )
    raw_dir = raw.get("step_direction")
    direction = -1 if (isinstance(raw_dir, (int, float)) and raw_dir < 0) else 1
    total_steps = max(1, non_negative_int(raw.get("total_steps")) or 1)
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


def parse_role_energy_pairs(raw: Any) -> tuple[tuple[str, float], ...]:
    """Parse per-role energy totals with positive-only filtering."""
    return parse_str_float_pairs(raw, ndigits=5, positive_only=True)


def parse_light_dim_curve(raw: Any) -> tuple[tuple[int, float], ...]:
    """Parse integer dimming-bucket to wattage pairs."""
    if not isinstance(raw, dict):
        return ()
    parsed: dict[int, float] = {}
    for k, v in raw.items():
        try:
            bucket = int(k)
        except TypeError, ValueError:
            continue
        if (
            1 <= bucket <= 100
            and isinstance(v, (int, float))
            and not isinstance(v, bool)
            and math.isfinite(v)
            and float(v) > 0.0
        ):
            parsed[bucket] = round(float(v), 2)
    return tuple(sorted(parsed.items()))


def parse_climate_loop(raw: Any) -> ClimateLoopState:
    """Deserialize ``ClimateLoopState`` with safe bounds."""
    if not isinstance(raw, dict):
        return ClimateLoopState()
    raw_base_room_t = optional_float(raw.get("lung_cool_baseline_room_temp_c"))
    base_room_t = (
        min(MAX_VALID_TEMP_C, max(MIN_VALID_TEMP_C, raw_base_room_t))
        if raw_base_room_t is not None
        else None
    )
    raw_base_tent_t = optional_float(raw.get("lung_cool_baseline_tent_temp_c"))
    base_tent_t = (
        min(MAX_VALID_TEMP_C, max(MIN_VALID_TEMP_C, raw_base_tent_t))
        if raw_base_tent_t is not None
        else None
    )
    return ClimateLoopState(
        pi_integral_error=signed_float(raw.get("pi_integral_error")),
        exhaust_saturated_seconds=non_negative_float(raw.get("exhaust_saturated_seconds")),
        cooler_latched=bool(raw.get("cooler_latched", False)),
        heater_latched=bool(raw.get("heater_latched", False)),
        dehumidifier_latched=bool(raw.get("dehumidifier_latched", False)),
        humidifier_latched=bool(raw.get("humidifier_latched", False)),
        lung_cool_assist_latched=bool(raw.get("lung_cool_assist_latched", False)),
        lung_dehum_assist_latched=bool(raw.get("lung_dehum_assist_latched", False)),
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
        lung_cool_baseline_room_temp_c=base_room_t,
        lung_cool_baseline_tent_temp_c=base_tent_t,
        lung_cool_no_benefit=bool(raw.get("lung_cool_no_benefit", False)),
        heat_limited_light_cut_pct=bounded_float(
            raw.get("heat_limited_light_cut_pct"),
            0.0,
            0.0,
            MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        ),
    )


def parse_energy_counters(raw: Any) -> EnergyCounters:
    """Deserialize ``EnergyCounters`` with bounded dimming telemetry."""
    if not isinstance(raw, dict):
        return EnergyCounters()
    raw_stable_bucket = raw.get("light_dim_stable_bucket")
    stable_bucket = (
        int(raw_stable_bucket)
        if isinstance(raw_stable_bucket, (int, float))
        and not isinstance(raw_stable_bucket, bool)
        and math.isfinite(raw_stable_bucket)
        and 1 <= int(raw_stable_bucket) <= 100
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


def parse_action_hint_state(raw: Any) -> ActionHintState:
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


def persistent_counters_to_dict(counters: PersistentCounters) -> dict[str, Any]:
    """Serialize ``PersistentCounters`` into a nested JSON-compatible dictionary."""
    loop = counters.climate_loop
    energy = counters.energy
    hints = counters.action_hints
    return {
        "run_started_at": dt_to_iso(counters.run_started_at),
        "phase_started_at": dt_to_iso(counters.phase_started_at),
        "accumulated_dli_mol_m2_d": finite_round(counters.accumulated_dli_mol_m2_d, 4),
        "daily_irrigation_seconds": {
            zone_id: finite_round(seconds, 3)
            for zone_id, seconds in counters.daily_irrigation_seconds
            if zone_id
        },
        "carbon_filter_wear_hours": finite_round(counters.carbon_filter_wear_hours, 4),
        "drying_equilibrium_hours": finite_round(counters.drying_equilibrium_hours, 4),
        "drying_intervention_seconds": finite_round(counters.drying_intervention_seconds, 2),
        "lamp_warmup_rise_c": finite_optional_round(counters.lamp_warmup_rise_c, 3),
        "lights_on_start_temp_c": finite_optional_round(counters.lights_on_start_temp_c, 2),
        "last_door_open_utc": dt_to_iso(counters.last_door_open_utc),
        "last_tick_utc": dt_to_iso(counters.last_tick_utc),
        "stability_score_ema": finite_round(counters.stability_score_ema, 2, fallback=100.0),
        "run_stability_sum_hours": finite_round(counters.run_stability_sum_hours, 4),
        "run_stability_hours": finite_round(counters.run_stability_hours, 4),
        "ppfd_target_dim_pct": finite_optional_round(counters.ppfd_target_dim_pct, 2),
        "thermal_shutoff_latched": bool(counters.thermal_shutoff_latched),
        "limit_binding_seconds": {
            role_key: finite_round(seconds, 2)
            for role_key, seconds in counters.limit_binding_seconds
            if role_key and seconds > 0.0
        },
        "saturation_active_seconds": {
            role_key: finite_round(seconds, 2)
            for role_key, seconds in counters.saturation_active_seconds
            if role_key and seconds > 0.0
        },
        "role_load": {
            role_key: {
                "demand_hours": finite_round(rl.demand_hours, 4),
                "saturated_hours": finite_round(rl.saturated_hours, 4),
                "user_capped_hours": finite_round(rl.user_capped_hours, 4),
                "idle_overshoot_hours": finite_round(rl.idle_overshoot_hours, 4),
                "thermal_dimming_hours": finite_round(rl.thermal_dimming_hours, 4),
                "cycles": max(0, int(rl.cycles)),
                "cycle_guard_hits": max(0, int(rl.cycle_guard_hits)),
                "lights_on_min_hours": finite_round(rl.lights_on_min_hours, 4),
                "lights_on_hours": finite_round(rl.lights_on_hours, 4),
            }
            for role_key, rl in counters.role_load
            if role_key
        },
        "lights_on_shift": lights_on_shift_to_dict(counters.lights_on_shift),
        "climate_loop": {
            "pi_integral_error": finite_round(loop.pi_integral_error, 4),
            "exhaust_saturated_seconds": finite_round(loop.exhaust_saturated_seconds, 2),
            "cooler_latched": bool(loop.cooler_latched),
            "heater_latched": bool(loop.heater_latched),
            "dehumidifier_latched": bool(loop.dehumidifier_latched),
            "humidifier_latched": bool(loop.humidifier_latched),
            "lung_cool_assist_latched": bool(loop.lung_cool_assist_latched),
            "lung_dehum_assist_latched": bool(loop.lung_dehum_assist_latched),
            "lung_cool_setpoint_offset_c": finite_round(loop.lung_cool_setpoint_offset_c, 3),
            "room_to_tent_gain": finite_round(
                loop.room_to_tent_gain, 3, fallback=DEFAULT_ROOM_TO_TENT_GAIN
            ),
            "lung_cool_baseline_room_temp_c": finite_optional_round(
                loop.lung_cool_baseline_room_temp_c, 2
            ),
            "lung_cool_baseline_tent_temp_c": finite_optional_round(
                loop.lung_cool_baseline_tent_temp_c, 2
            ),
            "lung_cool_no_benefit": bool(loop.lung_cool_no_benefit),
            "heat_limited_light_cut_pct": finite_round(loop.heat_limited_light_cut_pct, 2),
        },
        "energy": {
            "energy_kwh_current_run": finite_round(energy.energy_kwh_current_run, 5),
            "lifetime_energy_kwh": finite_round(energy.lifetime_energy_kwh, 5),
            "phase_energy_kwh": finite_round(energy.phase_energy_kwh, 5),
            "phase_energy_hours": finite_round(energy.phase_energy_hours, 4),
            "role_energy_kwh": {
                role: finite_round(kwh, 5)
                for role, kwh in energy.role_energy_kwh
                if role and kwh > 0.0
            },
            "light_dim_curve": {
                str(int(bucket)): finite_round(watts, 2)
                for bucket, watts in energy.light_dim_curve
                if 1 <= int(bucket) <= 100 and watts > 0.0
            },
            "light_dim_stable_bucket": energy.light_dim_stable_bucket,
            "light_dim_stable_seconds": finite_round(energy.light_dim_stable_seconds, 2),
        },
        "action_hints": {
            "pending_seconds": {
                code: finite_round(seconds, 2)
                for code, seconds in hints.pending_seconds
                if code and seconds > 0.0
            },
            "snoozed_until": {
                code: dt_to_iso(until) for code, until in hints.snoozed_until if code
            },
            "dismissed_codes": [code for code in hints.dismissed_codes if code],
            "active_since": {code: dt_to_iso(since) for code, since in hints.active_since if code},
            "baseline_error": {
                code: finite_round(err, 3) for code, err in hints.baseline_error if code
            },
            "counts": {code: max(0, int(cnt)) for code, cnt in hints.counts if code and cnt > 0},
        },
        "unmet_demand": {
            "observed_hours": finite_round(counters.unmet_demand.observed_hours, 4),
            "unmet_dehumidify_hours": finite_round(counters.unmet_demand.unmet_dehumidify_hours, 4),
            "unmet_humidify_hours": finite_round(counters.unmet_demand.unmet_humidify_hours, 4),
            "unmet_heating_hours": finite_round(counters.unmet_demand.unmet_heating_hours, 4),
            "unmet_cooling_hours": finite_round(counters.unmet_demand.unmet_cooling_hours, 4),
            "heat_humidity_conflict_hours": finite_round(
                counters.unmet_demand.heat_humidity_conflict_hours, 4
            ),
            "user_capped_exhaust_hours": finite_round(
                counters.unmet_demand.user_capped_exhaust_hours, 4
            ),
            "user_capped_circulation_hours": finite_round(
                counters.unmet_demand.user_capped_circulation_hours, 4
            ),
            "user_capped_light_hours": finite_round(
                counters.unmet_demand.user_capped_light_hours, 4
            ),
            "user_capped_lung_ventilation_hours": finite_round(
                counters.unmet_demand.user_capped_lung_ventilation_hours, 4
            ),
            "stratification_hours": finite_round(counters.unmet_demand.stratification_hours, 4),
        },
    }


def parse_persistent_counters(raw: Any) -> PersistentCounters:
    """Deserialize ``PersistentCounters`` from stored JSON."""
    if not isinstance(raw, dict):
        return PersistentCounters()
    irrig_pairs = parse_str_float_pairs(raw.get("daily_irrigation_seconds"))
    raw_ppfd_dim = optional_float(raw.get("ppfd_target_dim_pct"))
    # Clamp floor to 1% so a persisted 0% cannot lock the PPFD closed-loop dimmer off.
    ppfd_dim = min(100.0, max(1.0, raw_ppfd_dim)) if raw_ppfd_dim is not None else None
    raw_warmup_rise = optional_float(raw.get("lamp_warmup_rise_c"))
    lamp_warmup_rise = (
        min(DEFAULT_LAMP_WARMUP_MAX_RISE_C, max(0.0, raw_warmup_rise))
        if raw_warmup_rise is not None
        else None
    )
    raw_lights_on_temp = optional_float(raw.get("lights_on_start_temp_c"))
    lights_on_start_temp = (
        min(MAX_VALID_TEMP_C, max(MIN_VALID_TEMP_C, raw_lights_on_temp))
        if raw_lights_on_temp is not None
        else None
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
    role_load_pairs: tuple[tuple[str, RoleLoadCounters], ...] = ()
    if isinstance(raw_role_load, dict):
        parsed_roles: list[tuple[str, RoleLoadCounters]] = []
        for k, v in sorted(raw_role_load.items()):
            if not isinstance(k, str) or not k or not isinstance(v, dict):
                continue
            parsed_roles.append(
                (
                    k,
                    RoleLoadCounters(
                        demand_hours=non_negative_float(v.get("demand_hours")),
                        saturated_hours=non_negative_float(v.get("saturated_hours")),
                        user_capped_hours=non_negative_float(v.get("user_capped_hours")),
                        idle_overshoot_hours=non_negative_float(v.get("idle_overshoot_hours")),
                        thermal_dimming_hours=non_negative_float(v.get("thermal_dimming_hours")),
                        cycles=non_negative_int(v.get("cycles")),
                        cycle_guard_hits=non_negative_int(v.get("cycle_guard_hits")),
                        lights_on_min_hours=non_negative_float(v.get("lights_on_min_hours")),
                        lights_on_hours=non_negative_float(v.get("lights_on_hours")),
                    ),
                )
            )
        role_load_pairs = tuple(parsed_roles)

    raw_unmet = raw.get("unmet_demand")
    unmet = (
        UnmetDemandCounters(
            observed_hours=non_negative_float(raw_unmet.get("observed_hours")),
            unmet_dehumidify_hours=non_negative_float(raw_unmet.get("unmet_dehumidify_hours")),
            unmet_humidify_hours=non_negative_float(raw_unmet.get("unmet_humidify_hours")),
            unmet_heating_hours=non_negative_float(raw_unmet.get("unmet_heating_hours")),
            unmet_cooling_hours=non_negative_float(raw_unmet.get("unmet_cooling_hours")),
            heat_humidity_conflict_hours=non_negative_float(
                raw_unmet.get("heat_humidity_conflict_hours")
            ),
            user_capped_exhaust_hours=non_negative_float(
                raw_unmet.get("user_capped_exhaust_hours")
            ),
            user_capped_circulation_hours=non_negative_float(
                raw_unmet.get("user_capped_circulation_hours")
            ),
            user_capped_light_hours=non_negative_float(raw_unmet.get("user_capped_light_hours")),
            user_capped_lung_ventilation_hours=non_negative_float(
                raw_unmet.get("user_capped_lung_ventilation_hours")
            ),
            stratification_hours=non_negative_float(raw_unmet.get("stratification_hours")),
        )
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
        drying_intervention_seconds=non_negative_float(raw.get("drying_intervention_seconds")),
        lamp_warmup_rise_c=lamp_warmup_rise,
        lights_on_start_temp_c=lights_on_start_temp,
        last_door_open_utc=iso_to_dt(raw.get("last_door_open_utc")),
        last_tick_utc=iso_to_dt(raw.get("last_tick_utc")),
        stability_score_ema=bounded_float(raw.get("stability_score_ema"), 100.0, 0.0, 100.0),
        run_stability_sum_hours=non_negative_float(raw.get("run_stability_sum_hours")),
        run_stability_hours=non_negative_float(raw.get("run_stability_hours")),
        ppfd_target_dim_pct=ppfd_dim,
        thermal_shutoff_latched=bool(raw.get("thermal_shutoff_latched", False)),
        limit_binding_seconds=limit_sec_pairs,
        saturation_active_seconds=sat_sec_pairs,
        role_load=role_load_pairs,
        lights_on_shift=lights_on_shift_from_dict(raw.get("lights_on_shift")),
        climate_loop=parse_climate_loop(raw.get("climate_loop")),
        energy=parse_energy_counters(raw.get("energy")),
        action_hints=parse_action_hint_state(raw.get("action_hints")),
        unmet_demand=unmet,
    )
