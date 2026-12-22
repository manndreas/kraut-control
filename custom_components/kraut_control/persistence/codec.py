"""JSON dict codec for ``StoredGrowboxState`` with frozen run-history caching (TD-30)."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, time
from functools import lru_cache
from typing import TYPE_CHECKING, Any

from homeassistant.util import dt as dt_util

from ..const import (
    DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_LAMP_WARMUP_MAX_RISE_C,
    DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DEFAULT_LIMIT_RELEVANCE_SECONDS,
    DEFAULT_LUNG_COOL_MAX_OFFSET_C,
    DEFAULT_ROOM_TO_TENT_GAIN,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_PREFERENCES,
    JOURNAL_CATEGORIES,
    JOURNAL_CATEGORY_NOTE,
    MAX_CAMERA_LABEL_LENGTH,
    MAX_EXPECTED_HARVEST_DAY,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    MAX_JOURNAL_BODY_LENGTH,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TEXT_LENGTH,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MAX_ROOM_TO_TENT_GAIN,
    MAX_RUN_HISTORY,
    MAX_SNAPSHOT_NOTE_LENGTH,
    MAX_VALID_TEMP_C,
    MIN_EXPECTED_HARVEST_DAY,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_ROOM_TO_TENT_GAIN,
    MIN_VALID_TEMP_C,
)
from ..engine.irrigation import IrrigationZonePersistentState, IrrigationZoneStatus
from ..engine.models import (
    GrowthPhase,
    LightsOnShiftState,
    OperatingMode,
    PersistentCounters,
    RoleLoadCounters,
    UnmetDemandCounters,
)
from ..engine.profiles import PLAN_PHASES
from .store import (
    AiJournalMetadata,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    RunSnapshotRecord,
    TrichomeReading,
    bound_run_snapshots,
)

if TYPE_CHECKING:
    from .store import StoredGrowboxState

_LOCKED_ZONE_STATUSES: frozenset[IrrigationZoneStatus] = frozenset(
    {
        IrrigationZoneStatus.LOCKED_LEAK,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
    }
)


def serialize_stored_state(state: StoredGrowboxState) -> dict[str, Any]:
    """Serialize ``StoredGrowboxState`` into a JSON-compatible dictionary."""
    # Legacy v1.x keys (``current_run_name``, ``last_run_summary``) are written for
    # downgrade compatibility only; the runtime reads the typed fields.
    latest_summary = state.last_run_summary
    history_list = state.run_history
    resolved_run_name = state.current_run_metadata.run_name
    return {
        "active_phase": state.active_phase.value,
        "custom_recipe_subentry_id": state.custom_recipe_subentry_id,
        "operating_mode": state.operating_mode.value,
        "run_started_at": _dt_to_iso(state.counters.run_started_at),
        "phase_started_at": _dt_to_iso(state.counters.phase_started_at),
        "flower_started_at": _dt_to_iso(state.flower_started_at),
        "completed_flower_days": max(0, int(state.completed_flower_days)),
        "accumulated_dli_mol_m2_d": _finite_round(state.counters.accumulated_dli_mol_m2_d, 4),
        "daily_irrigation_seconds": {
            zone_id: _finite_round(seconds, 3)
            for zone_id, seconds in state.counters.daily_irrigation_seconds
            if zone_id
        },
        "carbon_filter_wear_hours": _finite_round(state.counters.carbon_filter_wear_hours, 4),
        "energy_kwh_current_run": _finite_round(state.counters.energy_kwh_current_run, 5),
        "lifetime_energy_kwh": _finite_round(state.counters.lifetime_energy_kwh, 5),
        "phase_energy_kwh": _finite_round(state.counters.phase_energy_kwh, 5),
        "phase_energy_hours": _finite_round(state.counters.phase_energy_hours, 4),
        "role_energy_kwh": {
            role: _finite_round(kwh, 5)
            for role, kwh in state.counters.role_energy_kwh
            if role and kwh > 0.0
        },
        "light_dim_curve": {
            str(int(bucket)): _finite_round(watts, 2)
            for bucket, watts in state.counters.light_dim_curve
            if 1 <= int(bucket) <= 100 and watts > 0.0
        },
        "light_dim_stable_bucket": state.counters.light_dim_stable_bucket,
        "light_dim_stable_seconds": _finite_round(state.counters.light_dim_stable_seconds, 2),
        "pi_integral_error": _finite_round(state.counters.pi_integral_error, 4),
        "exhaust_saturated_seconds": _finite_round(state.counters.exhaust_saturated_seconds, 2),
        "cooler_latched": bool(state.counters.cooler_latched),
        "heater_latched": bool(state.counters.heater_latched),
        "dehumidifier_latched": bool(state.counters.dehumidifier_latched),
        "humidifier_latched": bool(state.counters.humidifier_latched),
        "lung_cool_assist_latched": bool(state.counters.lung_cool_assist_latched),
        "lung_dehum_assist_latched": bool(state.counters.lung_dehum_assist_latched),
        "lung_cool_setpoint_offset_c": _finite_round(state.counters.lung_cool_setpoint_offset_c, 3),
        "room_to_tent_gain": _finite_round(
            state.counters.room_to_tent_gain, 3, fallback=DEFAULT_ROOM_TO_TENT_GAIN
        ),
        "lung_cool_baseline_room_temp_c": _finite_optional_round(
            state.counters.lung_cool_baseline_room_temp_c, 2
        ),
        "lung_cool_baseline_tent_temp_c": _finite_optional_round(
            state.counters.lung_cool_baseline_tent_temp_c, 2
        ),
        "drying_equilibrium_hours": _finite_round(state.counters.drying_equilibrium_hours, 4),
        "drying_intervention_seconds": _finite_round(state.counters.drying_intervention_seconds, 2),
        "lamp_warmup_rise_c": _finite_optional_round(state.counters.lamp_warmup_rise_c, 3),
        "lights_on_start_temp_c": _finite_optional_round(state.counters.lights_on_start_temp_c, 2),
        "last_door_open_utc": _dt_to_iso(state.counters.last_door_open_utc),
        "last_tick_utc": _dt_to_iso(state.counters.last_tick_utc),
        "stability_score_ema": _finite_round(state.counters.stability_score_ema, 2, fallback=100.0),
        "run_stability_sum_hours": _finite_round(state.counters.run_stability_sum_hours, 4),
        "run_stability_hours": _finite_round(state.counters.run_stability_hours, 4),
        "ppfd_target_dim_pct": _finite_optional_round(state.counters.ppfd_target_dim_pct, 2),
        "heat_limited_light_cut_pct": _finite_round(state.counters.heat_limited_light_cut_pct, 2),
        "thermal_shutoff_latched": bool(state.counters.thermal_shutoff_latched),
        "limit_binding_seconds": {
            role_key: _finite_round(seconds, 2)
            for role_key, seconds in state.counters.limit_binding_seconds
            if role_key and seconds > 0.0
        },
        "saturation_active_seconds": {
            role_key: _finite_round(seconds, 2)
            for role_key, seconds in state.counters.saturation_active_seconds
            if role_key and seconds > 0.0
        },
        "role_load": {
            role_key: {
                "demand_hours": _finite_round(rl.demand_hours, 4),
                "saturated_hours": _finite_round(rl.saturated_hours, 4),
                "user_capped_hours": _finite_round(rl.user_capped_hours, 4),
                "idle_overshoot_hours": _finite_round(rl.idle_overshoot_hours, 4),
                "thermal_dimming_hours": _finite_round(rl.thermal_dimming_hours, 4),
                "cycles": max(0, int(rl.cycles)),
                "cycle_guard_hits": max(0, int(rl.cycle_guard_hits)),
                "lights_on_min_hours": _finite_round(rl.lights_on_min_hours, 4),
                "lights_on_hours": _finite_round(rl.lights_on_hours, 4),
            }
            for role_key, rl in state.counters.role_load
            if role_key
        },
        "action_hint_pending_seconds": {
            code: _finite_round(seconds, 2)
            for code, seconds in state.counters.action_hint_pending_seconds
            if code and seconds > 0.0
        },
        "action_hint_snoozed_until": {
            code: _dt_to_iso(until)
            for code, until in state.counters.action_hint_snoozed_until
            if code
        },
        "action_hint_dismissed_codes": [
            code for code in state.counters.action_hint_dismissed_codes if code
        ],
        "action_hint_active_since": {
            code: _dt_to_iso(since)
            for code, since in state.counters.action_hint_active_since
            if code
        },
        "action_hint_baseline_error": {
            code: _finite_round(err, 3)
            for code, err in state.counters.action_hint_baseline_error
            if code
        },
        "action_hint_counts": {
            code: max(0, int(cnt))
            for code, cnt in state.counters.action_hint_counts
            if code and cnt > 0
        },
        "lights_on_shift": _lights_on_shift_to_dict(state.counters.lights_on_shift),
        "unmet_demand": {
            "observed_hours": _finite_round(state.counters.unmet_demand.observed_hours, 4),
            "unmet_dehumidify_hours": _finite_round(
                state.counters.unmet_demand.unmet_dehumidify_hours, 4
            ),
            "unmet_humidify_hours": _finite_round(
                state.counters.unmet_demand.unmet_humidify_hours, 4
            ),
            "unmet_heating_hours": _finite_round(
                state.counters.unmet_demand.unmet_heating_hours, 4
            ),
            "unmet_cooling_hours": _finite_round(
                state.counters.unmet_demand.unmet_cooling_hours, 4
            ),
            "saturated_humidify_hours": _finite_round(
                state.counters.unmet_demand.saturated_humidify_hours, 4
            ),
            "saturated_cooling_hours": _finite_round(
                state.counters.unmet_demand.saturated_cooling_hours, 4
            ),
            "heat_humidity_conflict_hours": _finite_round(
                state.counters.unmet_demand.heat_humidity_conflict_hours, 4
            ),
            "user_capped_exhaust_hours": _finite_round(
                state.counters.unmet_demand.user_capped_exhaust_hours, 4
            ),
            "user_capped_circulation_hours": _finite_round(
                state.counters.unmet_demand.user_capped_circulation_hours, 4
            ),
            "user_capped_light_hours": _finite_round(
                state.counters.unmet_demand.user_capped_light_hours, 4
            ),
            "user_capped_lung_ventilation_hours": _finite_round(
                state.counters.unmet_demand.user_capped_lung_ventilation_hours, 4
            ),
            "stratification_hours": _finite_round(
                state.counters.unmet_demand.stratification_hours, 4
            ),
        },
        "daily_budget_date": state.daily_budget_date,
        "maintenance_pause_until": _dt_to_iso(state.maintenance_pause_until),
        "inspection_light_until": _dt_to_iso(state.inspection_light_until),
        "manual_holds": {
            act_id: _dt_to_iso(until) for act_id, until in sorted(state.manual_holds.items())
        },
        "excluded_actuators": {
            act_id: _dt_to_iso(until) for act_id, until in sorted(state.excluded_actuators.items())
        },
        "irrigation_zones": {
            zone_id: _zone_state_to_dict(z_state)
            for zone_id, z_state in sorted(state.irrigation_zones.items())
            if zone_id
        },
        "curing_last_burped": {
            cid: _dt_to_iso(ts) for cid, ts in sorted(state.curing_last_burped.items()) if cid
        },
        "run_counter": max(1, int(state.run_counter)),
        "current_run_name": resolved_run_name,
        "current_run_metadata": _run_metadata_to_dict(
            replace(state.current_run_metadata, run_name=resolved_run_name)
        ),
        "current_run_phase_history": [
            _phase_record_to_dict(rec) for rec in state.current_run_phase_history
        ],
        "current_run_phase_plan": {
            phase.value: int(days)
            for phase in PLAN_PHASES
            if isinstance((days := state.current_run_phase_plan.get(phase.value)), int)
            and not isinstance(days, bool)
            and 1 <= days <= 365
        },
        "harvest_ready_marked": bool(state.harvest_ready_marked),
        "harvest_slot_fired_at": _dt_to_iso(state.harvest_slot_fired_at),
        "harvest_slot_active_window_end": _dt_to_iso(state.harvest_slot_active_window_end),
        "current_run_snapshots": [
            _snapshot_record_to_dict(rec)
            for rec in bound_run_snapshots(state.current_run_snapshots)
        ],
        "current_run_journal": [
            _journal_entry_to_dict(item)
            for item in state.current_run_journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]
        ],
        "run_history": [_run_summary_to_dict(item) for item in history_list[-MAX_RUN_HISTORY:]],
        "last_run_summary": (
            _run_summary_to_dict(latest_summary) if latest_summary is not None else None
        ),
    }


def deserialize_stored_state(
    state_cls: type[StoredGrowboxState],
    raw: dict[str, Any] | None,
    *,
    default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
    default_mode: OperatingMode = OperatingMode.AUTOPILOT,
) -> StoredGrowboxState:
    """Deserialize persisted state safely, falling back on invalid or missing fields."""
    if not isinstance(raw, dict):
        return state_cls(active_phase=default_phase, operating_mode=default_mode)

    phase = _parse_enum(GrowthPhase, raw.get("active_phase"), default_phase)
    mode = _parse_enum(OperatingMode, raw.get("operating_mode"), default_mode)
    counters = _parse_persistent_counters(raw)
    run_history, _legacy_last_run, phase_history, current_snapshots, current_journal = (
        _parse_run_collections(raw)
    )
    run_counter = _parse_run_counter(raw.get("run_counter"), run_history)

    raw_date = raw.get("daily_budget_date")
    budget_date = raw_date if isinstance(raw_date, str) and raw_date else None
    raw_recipe = raw.get("custom_recipe_subentry_id")
    recipe_id = raw_recipe if isinstance(raw_recipe, str) and raw_recipe else None

    zones_map, holds_map, excluded_map, curing_burped_map = _parse_runtime_maps(raw)

    raw_run_name = _optional_str(raw.get("current_run_name"))
    parsed_meta = _run_metadata_from_dict(raw.get("current_run_metadata"))
    # Prefer current_run_metadata.run_name over legacy top-level current_run_name.
    resolved_run_name = parsed_meta.run_name if parsed_meta.run_name is not None else raw_run_name
    resolved_meta = replace(parsed_meta, run_name=resolved_run_name)

    return state_cls(
        active_phase=phase,
        custom_recipe_subentry_id=recipe_id,
        operating_mode=mode,
        counters=counters,
        daily_budget_date=budget_date,
        maintenance_pause_until=_iso_to_dt(raw.get("maintenance_pause_until")),
        inspection_light_until=_iso_to_dt(raw.get("inspection_light_until")),
        manual_holds=holds_map,
        excluded_actuators=excluded_map,
        flower_started_at=_iso_to_dt(raw.get("flower_started_at")),
        completed_flower_days=max(0, int(_non_negative_float(raw.get("completed_flower_days")))),
        irrigation_zones=zones_map,
        curing_last_burped=curing_burped_map,
        run_counter=run_counter,
        current_run_metadata=resolved_meta,
        current_run_phase_history=phase_history,
        current_run_phase_plan=_parse_phase_plan(raw.get("current_run_phase_plan")),
        harvest_ready_marked=bool(raw.get("harvest_ready_marked", False)),
        harvest_slot_fired_at=_iso_to_dt(raw.get("harvest_slot_fired_at")),
        harvest_slot_active_window_end=_iso_to_dt(raw.get("harvest_slot_active_window_end")),
        current_run_snapshots=current_snapshots,
        current_run_journal=current_journal,
        run_history=run_history,
    )


def _finite_round(value: float, ndigits: int, *, fallback: float = 0.0) -> float:
    return round(value, ndigits) if math.isfinite(value) else fallback


def _finite_optional_round(value: float | None, ndigits: int) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(value, ndigits)


def _dt_to_iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _time_to_hhmm(value: time) -> str:
    return f"{value.hour:02d}:{value.minute:02d}"


def _parse_hhmm(raw: Any) -> time | None:
    if not isinstance(raw, str) or not raw:
        return None
    parsed = dt_util.parse_time(raw)
    if parsed is None:
        return None
    return time(parsed.hour, parsed.minute)


def _lights_on_shift_to_dict(shift: LightsOnShiftState | None) -> dict[str, Any] | None:
    if shift is None:
        return None
    return {
        "start_time": _time_to_hhmm(shift.start_time),
        "current_time": _time_to_hhmm(shift.current_time),
        "target_time": _time_to_hhmm(shift.target_time),
        "max_minutes_per_day": max(
            MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
            min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, int(shift.max_minutes_per_day)),
        ),
        "step_direction": 1 if shift.step_direction >= 0 else -1,
        "next_step_at_utc": _dt_to_iso(shift.next_step_at_utc),
        "total_steps": max(1, int(shift.total_steps)),
        "completed_steps": max(0, int(shift.completed_steps)),
    }


def _lights_on_shift_from_dict(raw: Any) -> LightsOnShiftState | None:
    if not isinstance(raw, dict):
        return None
    start_t = _parse_hhmm(raw.get("start_time"))
    current_t = _parse_hhmm(raw.get("current_time"))
    target_t = _parse_hhmm(raw.get("target_time"))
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
    total_steps = max(1, _non_negative_int(raw.get("total_steps")) or 1)
    completed_steps = min(total_steps, _non_negative_int(raw.get("completed_steps")))
    return LightsOnShiftState(
        start_time=start_t,
        current_time=current_t,
        target_time=target_t,
        max_minutes_per_day=step_cap,
        step_direction=direction,
        next_step_at_utc=_iso_to_dt(raw.get("next_step_at_utc")),
        total_steps=total_steps,
        completed_steps=completed_steps,
    )


def _parse_phase_plan(raw: Any) -> dict[str, int]:
    if not isinstance(raw, dict):
        return {}
    valid_keys = {phase.value for phase in PLAN_PHASES}
    plan: dict[str, int] = {}
    for key, val in raw.items():
        if (
            isinstance(key, str)
            and key in valid_keys
            and isinstance(val, (int, float))
            and not isinstance(val, bool)
            and math.isfinite(val)
        ):
            days = int(val)
            if 1 <= days <= 365:
                plan[key] = days
    return plan


def _iso_to_dt(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    parsed = dt_util.parse_datetime(value)
    if parsed is None:
        return None
    # Treat legacy naive timestamps as UTC so all in-memory datetimes stay tz-aware.
    return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed.astimezone(UTC)


def _non_negative_int(value: Any) -> int:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0, int(value))
    return 0


def _optional_float(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return None


def _non_negative_float(value: Any) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0.0, float(value))
    return 0.0


def _signed_float(value: Any) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return 0.0


def _bounded_float(value: Any, default: float, low: float, high: float) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return min(high, max(low, float(value)))
    return default


def _parse_enum[EnumT](enum_cls: type[EnumT], raw_value: Any, fallback: EnumT) -> EnumT:
    if isinstance(raw_value, str):
        try:
            return enum_cls(raw_value)  # type: ignore[call-arg]
        except ValueError:
            return fallback
    return fallback


def _optional_str(value: Any) -> str | None:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned if cleaned else None
    return None


def _optional_non_negative_int(value: Any) -> int | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0, int(value))
    return None


def _optional_non_negative_float(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0.0, float(value))
    return None


def _phase_record_to_dict(rec: PhaseRecord) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "phase": rec.phase,
        "started_at": _dt_to_iso(rec.started_at),
        "ended_at": _dt_to_iso(rec.ended_at),
        "duration_days": rec.duration_days,
        "custom_recipe_name": rec.custom_recipe_name,
    }
    if rec.energy_kwh is not None and math.isfinite(rec.energy_kwh) and rec.energy_kwh >= 0.0:
        payload["energy_kwh"] = round(rec.energy_kwh, 4)
    return payload


def _phase_record_from_dict(raw: Any) -> PhaseRecord | None:
    if not isinstance(raw, dict):
        return None
    phase = _optional_str(raw.get("phase"))
    started_at = _iso_to_dt(raw.get("started_at"))
    if phase is None or started_at is None:
        return None
    return PhaseRecord(
        phase=phase,
        started_at=started_at,
        ended_at=_iso_to_dt(raw.get("ended_at")),
        duration_days=_optional_non_negative_int(raw.get("duration_days")),
        custom_recipe_name=_optional_str(raw.get("custom_recipe_name")),
        energy_kwh=_optional_non_negative_float(raw.get("energy_kwh")),
    )


def _snapshot_record_to_dict(rec: RunSnapshotRecord) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "captured_at": _dt_to_iso(rec.captured_at),
        "file_path": rec.file_path,
        "run_day": max(1, int(rec.run_day)),
        "phase": rec.phase,
        "phase_day": max(1, int(rec.phase_day)),
        "slot_key": rec.slot_key,
        "canopy_temp_c": _finite_optional_round(rec.canopy_temp_c, 2),
        "canopy_rh_pct": _finite_optional_round(rec.canopy_rh_pct, 1),
        "leaf_vpd_kpa": _finite_optional_round(rec.leaf_vpd_kpa, 2),
    }
    if rec.camera_id is not None:
        payload["camera_id"] = rec.camera_id
    if rec.camera_label is not None:
        payload["camera_label"] = rec.camera_label
    if rec.note is not None:
        payload["note"] = rec.note
    if rec.starred:
        payload["starred"] = True
    if rec.exclude_from_timelapse:
        payload["exclude_from_timelapse"] = True
    return payload


def _snapshot_record_from_dict(raw: Any) -> RunSnapshotRecord | None:
    if not isinstance(raw, dict):
        return None
    captured_at = _iso_to_dt(raw.get("captured_at"))
    file_path = _optional_str(raw.get("file_path"))
    phase = _optional_str(raw.get("phase"))
    if captured_at is None or file_path is None or phase is None:
        return None
    raw_label = _optional_str(raw.get("camera_label"))
    raw_note = _optional_str(raw.get("note"))
    return RunSnapshotRecord(
        captured_at=captured_at,
        file_path=file_path,
        run_day=max(1, _non_negative_int(raw.get("run_day"))),
        phase=phase,
        phase_day=max(1, _non_negative_int(raw.get("phase_day"))),
        slot_key=_optional_str(raw.get("slot_key")),
        canopy_temp_c=_optional_float(raw.get("canopy_temp_c")),
        canopy_rh_pct=_optional_float(raw.get("canopy_rh_pct")),
        leaf_vpd_kpa=_optional_float(raw.get("leaf_vpd_kpa")),
        camera_id=_optional_str(raw.get("camera_id")),
        camera_label=raw_label[:MAX_CAMERA_LABEL_LENGTH] if raw_label is not None else None,
        note=raw_note[:MAX_SNAPSHOT_NOTE_LENGTH] if raw_note is not None else None,
        starred=bool(raw.get("starred", False)),
        exclude_from_timelapse=bool(raw.get("exclude_from_timelapse", False)),
    )


def _ai_metadata_to_dict(meta: AiJournalMetadata) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "source": "ai",
        "camera_attached": bool(meta.camera_attached),
        "user_photos_attached": max(0, int(meta.user_photos_attached)),
        "turn_count": max(1, int(meta.turn_count)),
    }
    if meta.ai_task_entity is not None:
        payload["ai_task_entity"] = meta.ai_task_entity
    if meta.language is not None:
        payload["language"] = meta.language
    if meta.focus is not None:
        payload["focus"] = meta.focus
    if meta.included_sections:
        payload["included_sections"] = list(meta.included_sections)
    return payload


def _ai_metadata_from_dict(raw: Any) -> AiJournalMetadata | None:
    if not isinstance(raw, dict):
        return None
    raw_sections = raw.get("included_sections")
    sections: tuple[str, ...] = (
        tuple(
            dict.fromkeys(sec for item in raw_sections if (sec := _optional_str(item)) is not None)
        )
        if isinstance(raw_sections, list)
        else ()
    )
    raw_focus = _optional_str(raw.get("focus"))
    return AiJournalMetadata(
        source="ai",
        ai_task_entity=_optional_str(raw.get("ai_task_entity")),
        language=_optional_str(raw.get("language")),
        focus=raw_focus[:MAX_JOURNAL_TEXT_LENGTH] if raw_focus is not None else None,
        included_sections=sections,
        camera_attached=bool(raw.get("camera_attached", False)),
        user_photos_attached=_non_negative_int(raw.get("user_photos_attached")),
        turn_count=max(1, _non_negative_int(raw.get("turn_count")) or 1),
    )


def _trichome_reading_to_dict(reading: TrichomeReading) -> dict[str, int]:
    return {
        "clear_pct": max(0, min(100, int(reading.clear_pct))),
        "cloudy_pct": max(0, min(100, int(reading.cloudy_pct))),
        "amber_pct": max(0, min(100, int(reading.amber_pct))),
    }


def _trichome_reading_from_dict(raw: Any) -> TrichomeReading | None:
    if not isinstance(raw, dict):
        return None
    vals: list[int] = []
    for key in ("clear_pct", "cloudy_pct", "amber_pct"):
        v = raw.get(key)
        if not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(v):
            return None
        iv = int(round(v))
        if iv < 0 or iv > 100:
            return None
        vals.append(iv)
    if sum(vals) != 100:
        return None
    return TrichomeReading(clear_pct=vals[0], cloudy_pct=vals[1], amber_pct=vals[2])


def _journal_entry_to_dict(entry: RunJournalEntry) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "entry_id": entry.entry_id,
        "timestamp_utc": _dt_to_iso(entry.timestamp_utc),
        "run_day": max(1, int(entry.run_day)),
        "phase": entry.phase,
        "phase_day": max(1, int(entry.phase_day)),
        "category": entry.category,
        "text": entry.text,
        "canopy_temp_c": _finite_optional_round(entry.canopy_temp_c, 2),
        "canopy_rh_pct": _finite_optional_round(entry.canopy_rh_pct, 1),
        "leaf_vpd_kpa": _finite_optional_round(entry.leaf_vpd_kpa, 2),
        "snapshot_path": entry.snapshot_path,
    }
    if entry.body is not None and entry.body.strip():
        payload["body"] = entry.body
    if entry.ai_metadata is not None:
        payload["ai_metadata"] = _ai_metadata_to_dict(entry.ai_metadata)
    if entry.trichome_reading is not None:
        payload["trichome_reading"] = _trichome_reading_to_dict(entry.trichome_reading)
    if entry.snapshot_paths:
        payload["snapshot_paths"] = list(entry.snapshot_paths)
    if entry.burped_container_ids:
        payload["burped_container_ids"] = list(entry.burped_container_ids)
    return payload


def _journal_entry_from_dict(raw: Any, *, fallback_idx: int) -> RunJournalEntry | None:
    if not isinstance(raw, dict):
        return None
    ts = _iso_to_dt(raw.get("timestamp_utc"))
    text = _optional_str(raw.get("text"))
    phase = _optional_str(raw.get("phase"))
    if ts is None or text is None or phase is None:
        return None
    raw_cat = _optional_str(raw.get("category"))
    category = raw_cat if raw_cat in JOURNAL_CATEGORIES else JOURNAL_CATEGORY_NOTE
    entry_id = _optional_str(raw.get("entry_id")) or f"j-{int(ts.timestamp())}-{fallback_idx}"
    raw_body = _optional_str(raw.get("body"))
    body = raw_body[:MAX_JOURNAL_BODY_LENGTH] if raw_body is not None else None
    ai_metadata = _ai_metadata_from_dict(raw.get("ai_metadata"))
    trichome_reading = _trichome_reading_from_dict(raw.get("trichome_reading"))
    raw_cids = raw.get("burped_container_ids")
    burped_ids: tuple[str, ...] = (
        tuple(dict.fromkeys(cid for item in raw_cids if (cid := _optional_str(item)) is not None))
        if isinstance(raw_cids, list)
        else ()
    )
    single_snap = _optional_str(raw.get("snapshot_path"))
    raw_snap_paths = raw.get("snapshot_paths")
    parsed_paths: list[str] = []
    if isinstance(raw_snap_paths, list):
        for item in raw_snap_paths:
            cleaned_p = _optional_str(item)
            if cleaned_p is not None and cleaned_p not in parsed_paths:
                parsed_paths.append(cleaned_p)
    if single_snap is not None and single_snap not in parsed_paths:
        parsed_paths.insert(0, single_snap)
    bounded_paths = tuple(parsed_paths[:MAX_JOURNAL_SNAPSHOT_PATHS])
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=ts,
        run_day=max(1, _non_negative_int(raw.get("run_day"))),
        phase=phase,
        phase_day=max(1, _non_negative_int(raw.get("phase_day"))),
        category=category,
        text=text[:MAX_JOURNAL_TEXT_LENGTH],
        body=body,
        ai_metadata=ai_metadata,
        trichome_reading=trichome_reading,
        canopy_temp_c=_optional_float(raw.get("canopy_temp_c")),
        canopy_rh_pct=_optional_float(raw.get("canopy_rh_pct")),
        leaf_vpd_kpa=_optional_float(raw.get("leaf_vpd_kpa")),
        snapshot_path=bounded_paths[0] if bounded_paths else None,
        snapshot_paths=bounded_paths,
        burped_container_ids=burped_ids,
    )


def _optional_positive_int(value: Any) -> int | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        val = int(value)
        return val if val > 0 else None
    return None


def _optional_positive_float(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        val = float(value)
        return round(val, 2) if val > 0.0 else None
    return None


def _optional_harvest_day(value: Any) -> int | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        val = int(value)
        if MIN_EXPECTED_HARVEST_DAY <= val <= MAX_EXPECTED_HARVEST_DAY:
            return val
    return None


def _harvest_slot_pref(value: Any) -> str:
    if isinstance(value, str):
        cleaned = value.strip().lower()
        if cleaned in HARVEST_SLOT_PREFERENCES:
            return cleaned
    return HARVEST_SLOT_ANY_TIME


def _run_metadata_to_dict(meta: RunMetadata) -> dict[str, Any]:
    return {
        "run_name": meta.run_name,
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "genetics_type": meta.genetics_type,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": _finite_optional_round(meta.dry_yield_grams, 2),
        "expected_harvest_day": meta.expected_harvest_day,
        "harvest_slot_preference": _harvest_slot_pref(meta.harvest_slot_preference),
    }


def _run_metadata_from_dict(raw: Any) -> RunMetadata:
    if not isinstance(raw, dict):
        return RunMetadata()
    return RunMetadata(
        run_name=_optional_str(raw.get("run_name")),
        cultivar=_optional_str(raw.get("cultivar")),
        breeder=_optional_str(raw.get("breeder")),
        genetics_type=_optional_str(raw.get("genetics_type")),
        plant_count=_optional_positive_int(raw.get("plant_count")),
        substrate_note=_optional_str(raw.get("substrate_note")),
        dry_yield_grams=_optional_positive_float(raw.get("dry_yield_grams")),
        expected_harvest_day=_optional_harvest_day(raw.get("expected_harvest_day")),
        harvest_slot_preference=_harvest_slot_pref(raw.get("harvest_slot_preference")),
    )


@lru_cache(maxsize=128)
def _build_cached_run_summary_dict(summary: LastRunSummary) -> dict[str, Any]:
    """Serialize an immutable archived run summary once for reuse across routine tick saves."""
    return {
        "run_id": summary.run_id,
        "run_number": max(1, int(summary.run_number)),
        "run_name": summary.run_name,
        "genetics_type": summary.genetics_type,
        "cultivar": summary.cultivar,
        "breeder": summary.breeder,
        "plant_count": summary.plant_count,
        "substrate_note": summary.substrate_note,
        "dry_yield_grams": _finite_optional_round(summary.dry_yield_grams, 2),
        **(
            {"expected_harvest_day": summary.expected_harvest_day}
            if summary.expected_harvest_day is not None
            else {}
        ),
        **(
            {"harvest_slot_preference": summary.harvest_slot_preference}
            if summary.harvest_slot_preference != HARVEST_SLOT_ANY_TIME
            else {}
        ),
        "started_at": _dt_to_iso(summary.started_at),
        "finished_at": _dt_to_iso(summary.finished_at),
        "total_days": max(0, int(summary.total_days)),
        "flower_days": max(0, int(summary.flower_days)),
        "total_energy_kwh": _finite_round(summary.total_energy_kwh, 4),
        "electricity_price_per_kwh": _finite_optional_round(summary.electricity_price_per_kwh, 4),
        "estimated_cost": _finite_optional_round(summary.estimated_cost, 2),
        "currency": summary.currency,
        "average_stability_score": _finite_optional_round(summary.average_stability_score, 2),
        "phase_history": [_phase_record_to_dict(rec) for rec in summary.phase_history],
        **(
            {
                "role_energy_kwh": {
                    role: _finite_round(kwh, 4)
                    for role, kwh in summary.role_energy_kwh
                    if role and kwh > 0.0
                }
            }
            if summary.role_energy_kwh
            else {}
        ),
        "drying_days": summary.drying_days,
        "drying_energy_kwh": _finite_optional_round(summary.drying_energy_kwh, 4),
        "drying_finished_at": _dt_to_iso(summary.drying_finished_at),
        "notes": summary.notes,
        "export_path": summary.export_path,
        "snapshots": [
            _snapshot_record_to_dict(rec) for rec in bound_run_snapshots(summary.snapshots)
        ],
        "timelapse_path": summary.timelapse_path,
        **(
            {
                "timelapse_paths": {
                    cam_id: rel_path
                    for cam_id, rel_path in summary.timelapse_paths
                    if cam_id and rel_path
                }
            }
            if summary.timelapse_paths
            else {}
        ),
        "journal": [
            _journal_entry_to_dict(item) for item in summary.journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]
        ],
    }


def _run_summary_to_dict(summary: LastRunSummary) -> dict[str, Any]:
    """Return a fresh mutable copy of the cached summary dict so callers cannot poison the cache."""
    cached = _build_cached_run_summary_dict(summary)
    return {
        **cached,
        "phase_history": [dict(rec) for rec in cached["phase_history"]],
        **(
            {"role_energy_kwh": dict(cached["role_energy_kwh"])}
            if "role_energy_kwh" in cached
            else {}
        ),
        **(
            {"timelapse_paths": dict(cached["timelapse_paths"])}
            if "timelapse_paths" in cached
            else {}
        ),
        "snapshots": [dict(rec) for rec in cached["snapshots"]],
        "journal": [
            {
                **item,
                **(
                    {
                        "ai_metadata": {
                            **item["ai_metadata"],
                            **(
                                {
                                    "included_sections": list(
                                        item["ai_metadata"]["included_sections"]
                                    )
                                }
                                if "included_sections" in item["ai_metadata"]
                                else {}
                            ),
                        }
                    }
                    if "ai_metadata" in item
                    else {}
                ),
                **(
                    {"trichome_reading": dict(item["trichome_reading"])}
                    if "trichome_reading" in item
                    else {}
                ),
                **(
                    {"snapshot_paths": list(item["snapshot_paths"])}
                    if "snapshot_paths" in item
                    else {}
                ),
                **(
                    {"burped_container_ids": list(item["burped_container_ids"])}
                    if "burped_container_ids" in item
                    else {}
                ),
            }
            for item in cached["journal"]
        ],
    }


def _run_summary_from_dict(raw: Any, *, fallback_number: int) -> LastRunSummary | None:
    if not isinstance(raw, dict):
        return None
    finished_at = _iso_to_dt(raw.get("finished_at"))
    if finished_at is None:
        return None
    raw_num = _optional_non_negative_int(raw.get("run_number"))
    run_number = max(1, raw_num) if raw_num is not None and raw_num > 0 else max(1, fallback_number)
    run_id = _optional_str(raw.get("run_id")) or f"run-{run_number:03d}"
    phases: list[PhaseRecord] = []
    raw_phases = raw.get("phase_history")
    if isinstance(raw_phases, list):
        for item in raw_phases:
            rec = _phase_record_from_dict(item)
            if rec is not None:
                phases.append(rec)
    snapshots: list[RunSnapshotRecord] = []
    raw_snaps = raw.get("snapshots")
    if isinstance(raw_snaps, list):
        for item in raw_snaps:
            snap = _snapshot_record_from_dict(item)
            if snap is not None:
                snapshots.append(snap)
        snapshots = bound_run_snapshots(snapshots)
    raw_tl_paths = raw.get("timelapse_paths")
    tl_pairs: tuple[tuple[str, str], ...] = ()
    if isinstance(raw_tl_paths, dict):
        tl_pairs = tuple(
            (k_clean, v_clean)
            for k, v in sorted(raw_tl_paths.items())
            if (k_clean := _optional_str(k)) is not None
            and (v_clean := _optional_str(v)) is not None
        )
    journal_entries: list[RunJournalEntry] = []
    raw_journal = raw.get("journal")
    if isinstance(raw_journal, list):
        for idx, item in enumerate(raw_journal, start=1):
            j_entry = _journal_entry_from_dict(item, fallback_idx=idx)
            if j_entry is not None:
                journal_entries.append(j_entry)
        if len(journal_entries) > MAX_JOURNAL_ENTRIES_PER_RUN:
            journal_entries = journal_entries[-MAX_JOURNAL_ENTRIES_PER_RUN:]
    return LastRunSummary(
        finished_at=finished_at,
        total_days=_non_negative_int(raw.get("total_days")),
        flower_days=_non_negative_int(raw.get("flower_days")),
        total_energy_kwh=_non_negative_float(raw.get("total_energy_kwh")),
        average_stability_score=_optional_float(raw.get("average_stability_score")),
        run_id=run_id,
        run_number=run_number,
        run_name=_optional_str(raw.get("run_name")),
        genetics_type=_optional_str(raw.get("genetics_type")),
        cultivar=_optional_str(raw.get("cultivar")),
        breeder=_optional_str(raw.get("breeder")),
        plant_count=_optional_positive_int(raw.get("plant_count")),
        substrate_note=_optional_str(raw.get("substrate_note")),
        dry_yield_grams=_optional_positive_float(raw.get("dry_yield_grams")),
        expected_harvest_day=_optional_harvest_day(raw.get("expected_harvest_day")),
        harvest_slot_preference=_harvest_slot_pref(raw.get("harvest_slot_preference")),
        started_at=_iso_to_dt(raw.get("started_at")),
        electricity_price_per_kwh=_optional_non_negative_float(
            raw.get("electricity_price_per_kwh")
        ),
        estimated_cost=_optional_non_negative_float(raw.get("estimated_cost")),
        currency=_optional_str(raw.get("currency")),
        phase_history=tuple(phases),
        role_energy_kwh=_parse_role_energy_pairs(raw.get("role_energy_kwh")),
        drying_days=_optional_non_negative_int(raw.get("drying_days")),
        drying_energy_kwh=_optional_non_negative_float(raw.get("drying_energy_kwh")),
        drying_finished_at=_iso_to_dt(raw.get("drying_finished_at")),
        notes=_optional_str(raw.get("notes")),
        export_path=_optional_str(raw.get("export_path")),
        snapshots=tuple(snapshots),
        timelapse_path=_optional_str(raw.get("timelapse_path")),
        timelapse_paths=tl_pairs,
        journal=tuple(journal_entries),
    )


def _zone_state_to_dict(state: IrrigationZonePersistentState) -> dict[str, Any]:
    return {
        "daily_runtime_seconds": _finite_round(state.daily_runtime_seconds, 3),
        "pulse_started_at": _dt_to_iso(state.pulse_started_at),
        "pulse_target_seconds": _finite_optional_round(state.pulse_target_seconds, 3),
        "pulse_is_manual": state.pulse_is_manual,
        "soak_until": _dt_to_iso(state.soak_until),
        "last_completed_watering_at": _dt_to_iso(state.last_completed_watering_at),
        "cycle_baseline_vwc_pct": _finite_optional_round(state.cycle_baseline_vwc_pct, 2),
        "pulses_in_current_cycle": state.pulses_in_current_cycle,
        "locked_status": state.locked_status.value if state.locked_status is not None else None,
        "manual_pulse_requested": state.manual_pulse_requested,
    }


def _zone_state_from_dict(raw: dict[str, Any]) -> IrrigationZonePersistentState:
    baseline = _optional_float(raw.get("cycle_baseline_vwc_pct"))
    raw_target = _optional_float(raw.get("pulse_target_seconds"))
    pulse_target = max(0.0, raw_target) if raw_target is not None else None
    raw_lock = raw.get("locked_status")
    locked: IrrigationZoneStatus | None = None
    if isinstance(raw_lock, str):
        try:
            parsed_lock = IrrigationZoneStatus(raw_lock)
        except ValueError:
            parsed_lock = None
        # Ignore non-lock statuses so corrupt JSON cannot wedge a zone in an invalid lock.
        if parsed_lock in _LOCKED_ZONE_STATUSES:
            locked = parsed_lock

    return IrrigationZonePersistentState(
        daily_runtime_seconds=_non_negative_float(raw.get("daily_runtime_seconds")),
        pulse_started_at=_iso_to_dt(raw.get("pulse_started_at")),
        pulse_target_seconds=pulse_target,
        pulse_is_manual=bool(raw.get("pulse_is_manual", False)),
        soak_until=_iso_to_dt(raw.get("soak_until")),
        last_completed_watering_at=_iso_to_dt(raw.get("last_completed_watering_at")),
        cycle_baseline_vwc_pct=baseline,
        pulses_in_current_cycle=_non_negative_int(raw.get("pulses_in_current_cycle")),
        locked_status=locked,
        manual_pulse_requested=bool(raw.get("manual_pulse_requested", False)),
    )


def _parse_role_energy_pairs(raw: Any) -> tuple[tuple[str, float], ...]:
    if not isinstance(raw, dict):
        return ()
    return tuple(
        (k, round(float(v), 5))
        for k, v in sorted(raw.items())
        if isinstance(k, str)
        and k
        and isinstance(v, (int, float))
        and not isinstance(v, bool)
        and math.isfinite(v)
        and float(v) > 0.0
    )


def _parse_light_dim_curve(raw: Any) -> tuple[tuple[int, float], ...]:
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


def _parse_persistent_counters(raw: dict[str, Any]) -> PersistentCounters:
    raw_irrig = raw.get("daily_irrigation_seconds")
    irrig_pairs: tuple[tuple[str, float], ...] = ()
    if isinstance(raw_irrig, dict):
        irrig_pairs = tuple(
            (k, max(0.0, float(v)))
            for k, v in sorted(raw_irrig.items())
            if isinstance(k, str)
            and k
            and isinstance(v, (int, float))
            and not isinstance(v, bool)
            and math.isfinite(v)
        )

    raw_ppfd_dim = _optional_float(raw.get("ppfd_target_dim_pct"))
    # Clamp floor to 1% so a persisted 0% cannot lock the PPFD closed-loop dimmer off.
    ppfd_dim = min(100.0, max(1.0, raw_ppfd_dim)) if raw_ppfd_dim is not None else None
    raw_warmup_rise = _optional_float(raw.get("lamp_warmup_rise_c"))
    lamp_warmup_rise = (
        min(DEFAULT_LAMP_WARMUP_MAX_RISE_C, max(0.0, raw_warmup_rise))
        if raw_warmup_rise is not None
        else None
    )
    raw_lights_on_temp = _optional_float(raw.get("lights_on_start_temp_c"))
    lights_on_start_temp = (
        min(MAX_VALID_TEMP_C, max(MIN_VALID_TEMP_C, raw_lights_on_temp))
        if raw_lights_on_temp is not None
        else None
    )

    raw_limit_sec = raw.get("limit_binding_seconds")
    limit_sec_pairs: tuple[tuple[str, float], ...] = ()
    if isinstance(raw_limit_sec, dict):
        limit_sec_pairs = tuple(
            (k, round(min(DEFAULT_LIMIT_RELEVANCE_SECONDS, max(0.0, float(v))), 2))
            for k, v in sorted(raw_limit_sec.items())
            if isinstance(k, str)
            and k
            and isinstance(v, (int, float))
            and not isinstance(v, bool)
            and math.isfinite(v)
            and float(v) > 0.0
        )

    raw_sat_sec = raw.get("saturation_active_seconds")
    sat_sec_pairs: tuple[tuple[str, float], ...] = ()
    if isinstance(raw_sat_sec, dict):
        sat_sec_pairs = tuple(
            (k, round(min(DEFAULT_APPLIANCE_SATURATION_SECONDS, max(0.0, float(v))), 2))
            for k, v in sorted(raw_sat_sec.items())
            if isinstance(k, str)
            and k
            and isinstance(v, (int, float))
            and not isinstance(v, bool)
            and math.isfinite(v)
            and float(v) > 0.0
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
                        demand_hours=_non_negative_float(v.get("demand_hours")),
                        saturated_hours=_non_negative_float(v.get("saturated_hours")),
                        user_capped_hours=_non_negative_float(v.get("user_capped_hours")),
                        idle_overshoot_hours=_non_negative_float(v.get("idle_overshoot_hours")),
                        thermal_dimming_hours=_non_negative_float(v.get("thermal_dimming_hours")),
                        cycles=_non_negative_int(v.get("cycles")),
                        cycle_guard_hits=_non_negative_int(v.get("cycle_guard_hits")),
                        lights_on_min_hours=_non_negative_float(v.get("lights_on_min_hours")),
                        lights_on_hours=_non_negative_float(v.get("lights_on_hours")),
                    ),
                )
            )
        role_load_pairs = tuple(parsed_roles)

    raw_hint_pending = raw.get("action_hint_pending_seconds")
    hint_pending_pairs: tuple[tuple[str, float], ...] = ()
    if isinstance(raw_hint_pending, dict):
        hint_pending_pairs = tuple(
            (k, round(min(DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS, max(0.0, float(v))), 2))
            for k, v in sorted(raw_hint_pending.items())
            if isinstance(k, str)
            and k
            and isinstance(v, (int, float))
            and not isinstance(v, bool)
            and math.isfinite(v)
            and float(v) > 0.0
        )

    raw_hint_snooze = raw.get("action_hint_snoozed_until")
    hint_snooze_pairs: tuple[tuple[str, datetime], ...] = ()
    if isinstance(raw_hint_snooze, dict):
        hint_snooze_pairs = tuple(
            (k, parsed_dt)
            for k, v in sorted(raw_hint_snooze.items())
            if isinstance(k, str) and k and (parsed_dt := _iso_to_dt(v)) is not None
        )

    raw_hint_dismissed = raw.get("action_hint_dismissed_codes")
    hint_dismissed: tuple[str, ...] = ()
    if isinstance(raw_hint_dismissed, list):
        hint_dismissed = tuple(
            sorted({c for item in raw_hint_dismissed if (c := _optional_str(item)) is not None})
        )

    raw_hint_since = raw.get("action_hint_active_since")
    hint_since_pairs: tuple[tuple[str, datetime], ...] = ()
    if isinstance(raw_hint_since, dict):
        hint_since_pairs = tuple(
            (k, parsed_dt)
            for k, v in sorted(raw_hint_since.items())
            if isinstance(k, str) and k and (parsed_dt := _iso_to_dt(v)) is not None
        )

    raw_hint_baseline = raw.get("action_hint_baseline_error")
    hint_baseline_pairs: tuple[tuple[str, float], ...] = ()
    if isinstance(raw_hint_baseline, dict):
        hint_baseline_pairs = tuple(
            (k, round(max(0.0, float(v)), 3))
            for k, v in sorted(raw_hint_baseline.items())
            if isinstance(k, str)
            and k
            and isinstance(v, (int, float))
            and not isinstance(v, bool)
            and math.isfinite(v)
        )

    raw_hint_counts = raw.get("action_hint_counts")
    hint_count_pairs: tuple[tuple[str, int], ...] = ()
    if isinstance(raw_hint_counts, dict):
        hint_count_pairs = tuple(
            (k, cnt)
            for k, v in sorted(raw_hint_counts.items())
            if isinstance(k, str) and k and (cnt := _non_negative_int(v)) > 0
        )

    raw_unmet = raw.get("unmet_demand")
    unmet = (
        UnmetDemandCounters(
            observed_hours=_non_negative_float(raw_unmet.get("observed_hours")),
            unmet_dehumidify_hours=_non_negative_float(raw_unmet.get("unmet_dehumidify_hours")),
            unmet_humidify_hours=_non_negative_float(raw_unmet.get("unmet_humidify_hours")),
            unmet_heating_hours=_non_negative_float(raw_unmet.get("unmet_heating_hours")),
            unmet_cooling_hours=_non_negative_float(raw_unmet.get("unmet_cooling_hours")),
            saturated_humidify_hours=_non_negative_float(raw_unmet.get("saturated_humidify_hours")),
            saturated_cooling_hours=_non_negative_float(raw_unmet.get("saturated_cooling_hours")),
            heat_humidity_conflict_hours=_non_negative_float(
                raw_unmet.get("heat_humidity_conflict_hours")
            ),
            user_capped_exhaust_hours=_non_negative_float(
                raw_unmet.get("user_capped_exhaust_hours")
            ),
            user_capped_circulation_hours=_non_negative_float(
                raw_unmet.get("user_capped_circulation_hours")
            ),
            user_capped_light_hours=_non_negative_float(raw_unmet.get("user_capped_light_hours")),
            user_capped_lung_ventilation_hours=_non_negative_float(
                raw_unmet.get("user_capped_lung_ventilation_hours")
            ),
            stratification_hours=_non_negative_float(raw_unmet.get("stratification_hours")),
        )
        if isinstance(raw_unmet, dict)
        else UnmetDemandCounters()
    )

    raw_stable_bucket = raw.get("light_dim_stable_bucket")
    stable_bucket = (
        int(raw_stable_bucket)
        if isinstance(raw_stable_bucket, (int, float))
        and not isinstance(raw_stable_bucket, bool)
        and math.isfinite(raw_stable_bucket)
        and 1 <= int(raw_stable_bucket) <= 100
        else None
    )
    raw_base_room_t = _optional_float(raw.get("lung_cool_baseline_room_temp_c"))
    base_room_t = (
        min(MAX_VALID_TEMP_C, max(MIN_VALID_TEMP_C, raw_base_room_t))
        if raw_base_room_t is not None
        else None
    )
    raw_base_tent_t = _optional_float(raw.get("lung_cool_baseline_tent_temp_c"))
    base_tent_t = (
        min(MAX_VALID_TEMP_C, max(MIN_VALID_TEMP_C, raw_base_tent_t))
        if raw_base_tent_t is not None
        else None
    )

    return PersistentCounters(
        run_started_at=_iso_to_dt(raw.get("run_started_at")),
        phase_started_at=_iso_to_dt(raw.get("phase_started_at")),
        accumulated_dli_mol_m2_d=_non_negative_float(raw.get("accumulated_dli_mol_m2_d")),
        daily_irrigation_seconds=irrig_pairs,
        carbon_filter_wear_hours=_non_negative_float(raw.get("carbon_filter_wear_hours")),
        energy_kwh_current_run=_non_negative_float(raw.get("energy_kwh_current_run")),
        lifetime_energy_kwh=_non_negative_float(raw.get("lifetime_energy_kwh")),
        phase_energy_kwh=_non_negative_float(raw.get("phase_energy_kwh")),
        phase_energy_hours=_non_negative_float(raw.get("phase_energy_hours")),
        role_energy_kwh=_parse_role_energy_pairs(raw.get("role_energy_kwh")),
        light_dim_curve=_parse_light_dim_curve(raw.get("light_dim_curve")),
        light_dim_stable_bucket=stable_bucket,
        light_dim_stable_seconds=_bounded_float(
            raw.get("light_dim_stable_seconds"),
            0.0,
            0.0,
            DEFAULT_LIGHT_DIM_CURVE_STABLE_SECONDS,
        ),
        pi_integral_error=_signed_float(raw.get("pi_integral_error")),
        exhaust_saturated_seconds=_non_negative_float(raw.get("exhaust_saturated_seconds")),
        cooler_latched=bool(raw.get("cooler_latched", False)),
        heater_latched=bool(raw.get("heater_latched", False)),
        dehumidifier_latched=bool(raw.get("dehumidifier_latched", False)),
        humidifier_latched=bool(raw.get("humidifier_latched", False)),
        lung_cool_assist_latched=bool(raw.get("lung_cool_assist_latched", False)),
        lung_dehum_assist_latched=bool(raw.get("lung_dehum_assist_latched", False)),
        lung_cool_setpoint_offset_c=_bounded_float(
            raw.get("lung_cool_setpoint_offset_c"),
            0.0,
            0.0,
            DEFAULT_LUNG_COOL_MAX_OFFSET_C,
        ),
        room_to_tent_gain=_bounded_float(
            raw.get("room_to_tent_gain"),
            DEFAULT_ROOM_TO_TENT_GAIN,
            MIN_ROOM_TO_TENT_GAIN,
            MAX_ROOM_TO_TENT_GAIN,
        ),
        lung_cool_baseline_room_temp_c=base_room_t,
        lung_cool_baseline_tent_temp_c=base_tent_t,
        drying_equilibrium_hours=_non_negative_float(raw.get("drying_equilibrium_hours")),
        drying_intervention_seconds=_non_negative_float(raw.get("drying_intervention_seconds")),
        lamp_warmup_rise_c=lamp_warmup_rise,
        lights_on_start_temp_c=lights_on_start_temp,
        last_door_open_utc=_iso_to_dt(raw.get("last_door_open_utc")),
        last_tick_utc=_iso_to_dt(raw.get("last_tick_utc")),
        stability_score_ema=_bounded_float(raw.get("stability_score_ema"), 100.0, 0.0, 100.0),
        run_stability_sum_hours=_non_negative_float(raw.get("run_stability_sum_hours")),
        run_stability_hours=_non_negative_float(raw.get("run_stability_hours")),
        ppfd_target_dim_pct=ppfd_dim,
        heat_limited_light_cut_pct=_bounded_float(
            raw.get("heat_limited_light_cut_pct"),
            0.0,
            0.0,
            MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        ),
        thermal_shutoff_latched=bool(raw.get("thermal_shutoff_latched", False)),
        limit_binding_seconds=limit_sec_pairs,
        saturation_active_seconds=sat_sec_pairs,
        role_load=role_load_pairs,
        action_hint_pending_seconds=hint_pending_pairs,
        action_hint_snoozed_until=hint_snooze_pairs,
        action_hint_dismissed_codes=hint_dismissed,
        action_hint_active_since=hint_since_pairs,
        action_hint_baseline_error=hint_baseline_pairs,
        action_hint_counts=hint_count_pairs,
        lights_on_shift=_lights_on_shift_from_dict(raw.get("lights_on_shift")),
        unmet_demand=unmet,
    )


def _parse_run_collections(
    raw: dict[str, Any],
) -> tuple[
    list[LastRunSummary],
    LastRunSummary | None,
    list[PhaseRecord],
    list[RunSnapshotRecord],
    list[RunJournalEntry],
]:
    run_history: list[LastRunSummary] = []
    raw_history = raw.get("run_history")
    if isinstance(raw_history, list):
        for idx, item in enumerate(raw_history, start=1):
            if (parsed := _run_summary_from_dict(item, fallback_number=idx)) is not None:
                run_history.append(parsed)
        if len(run_history) > MAX_RUN_HISTORY:
            run_history = run_history[-MAX_RUN_HISTORY:]

    last_run = _run_summary_from_dict(raw.get("last_run_summary"), fallback_number=1)
    # Reconcile pre-run_history stores (only last_run_summary) and vice versa.
    if not run_history and last_run is not None:
        run_history = [last_run]
    elif run_history and last_run is None:
        last_run = run_history[-1]

    raw_phases = raw.get("current_run_phase_history")
    phase_history = (
        [rec for item in raw_phases if (rec := _phase_record_from_dict(item)) is not None]
        if isinstance(raw_phases, list)
        else []
    )

    raw_snapshots = raw.get("current_run_snapshots")
    current_snapshots = (
        [snap for item in raw_snapshots if (snap := _snapshot_record_from_dict(item)) is not None]
        if isinstance(raw_snapshots, list)
        else []
    )
    current_snapshots = bound_run_snapshots(current_snapshots)

    raw_journal = raw.get("current_run_journal")
    current_journal = (
        [
            j_entry
            for idx, item in enumerate(raw_journal, start=1)
            if (j_entry := _journal_entry_from_dict(item, fallback_idx=idx)) is not None
        ]
        if isinstance(raw_journal, list)
        else []
    )
    if len(current_journal) > MAX_JOURNAL_ENTRIES_PER_RUN:
        current_journal = current_journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]

    return run_history, last_run, phase_history, current_snapshots, current_journal


def _parse_run_counter(raw_counter: Any, run_history: list[LastRunSummary]) -> int:
    default_counter = max((r.run_number for r in run_history), default=0) + 1
    if (
        isinstance(raw_counter, (int, float))
        and not isinstance(raw_counter, bool)
        and math.isfinite(raw_counter)
    ):
        return max(1, int(raw_counter))
    return max(1, default_counter if run_history else 1)


def _parse_runtime_maps(
    raw: dict[str, Any],
) -> tuple[
    dict[str, IrrigationZonePersistentState],
    dict[str, datetime],
    dict[str, datetime | None],
    dict[str, datetime],
]:
    zones_map: dict[str, IrrigationZonePersistentState] = {}
    if isinstance(raw_zones := raw.get("irrigation_zones"), dict):
        for z_id, z_payload in raw_zones.items():
            if isinstance(z_id, str) and z_id and isinstance(z_payload, dict):
                zones_map[z_id] = _zone_state_from_dict(z_payload)

    holds_map: dict[str, datetime] = {}
    if isinstance(raw_holds := raw.get("manual_holds"), dict):
        for act_id, raw_until in raw_holds.items():
            parsed_until = _iso_to_dt(raw_until)
            if isinstance(act_id, str) and act_id and parsed_until is not None:
                holds_map[act_id] = parsed_until

    excluded_map: dict[str, datetime | None] = {}
    if isinstance(raw_excluded := raw.get("excluded_actuators"), dict):
        for act_id, raw_until in raw_excluded.items():
            if not isinstance(act_id, str) or not act_id:
                continue
            # None means indefinite exclusion (unlike manual_holds, which require an expiry).
            if raw_until is None:
                excluded_map[act_id] = None
            elif (parsed_excl := _iso_to_dt(raw_until)) is not None:
                excluded_map[act_id] = parsed_excl

    curing_burped_map: dict[str, datetime] = {}
    if isinstance(raw_burped := raw.get("curing_last_burped"), dict):
        for cid, raw_ts in raw_burped.items():
            parsed_ts = _iso_to_dt(raw_ts)
            if isinstance(cid, str) and cid and parsed_ts is not None:
                curing_burped_map[cid] = parsed_ts

    return zones_map, holds_map, excluded_map, curing_burped_map
