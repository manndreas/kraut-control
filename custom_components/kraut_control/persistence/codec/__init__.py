"""JSON dict codec for ``StoredGrowboxState`` with frozen run-history caching."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from ...const import MAX_JOURNAL_ENTRIES_PER_RUN, MAX_RUN_HISTORY
from ...engine.irrigation import IrrigationZonePersistentState, IrrigationZoneStatus
from ...engine.models import GrowthPhase, OperatingMode
from ...engine.profiles import PLAN_PHASES
from ..store import bound_run_snapshots
from .counters import parse_persistent_counters, persistent_counters_to_dict
from .primitives import (
    dt_to_iso,
    finite_optional_round,
    finite_round,
    iso_to_dt,
    non_negative_float,
    non_negative_int,
    optional_float,
    parse_enum,
)
from .runs import (
    _build_cached_run_summary_dict,
    journal_entry_to_dict,
    parse_phase_plan,
    parse_run_collections,
    parse_run_counter,
    phase_record_to_dict,
    run_metadata_from_dict,
    run_metadata_to_dict,
    run_summary_to_dict,
    snapshot_record_to_dict,
)

if TYPE_CHECKING:
    from ..store import StoredGrowboxState

__all__ = [
    "_build_cached_run_summary_dict",
    "deserialize_stored_state",
    "serialize_stored_state",
]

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
    return {
        "active_phase": state.active_phase.value,
        "custom_recipe_subentry_id": state.custom_recipe_subentry_id,
        "operating_mode": state.operating_mode.value,
        "counters": persistent_counters_to_dict(state.counters),
        "flower_started_at": dt_to_iso(state.flower_started_at),
        "completed_flower_days": max(0, int(state.completed_flower_days)),
        "daily_budget_date": state.daily_budget_date,
        "maintenance_pause_until": dt_to_iso(state.maintenance_pause_until),
        "inspection_light_until": dt_to_iso(state.inspection_light_until),
        "manual_holds": {
            act_id: dt_to_iso(until) for act_id, until in sorted(state.manual_holds.items())
        },
        "excluded_actuators": {
            act_id: dt_to_iso(until) for act_id, until in sorted(state.excluded_actuators.items())
        },
        "irrigation_zones": {
            zone_id: _zone_state_to_dict(z_state)
            for zone_id, z_state in sorted(state.irrigation_zones.items())
            if zone_id
        },
        "curing_last_burped": {
            cid: dt_to_iso(ts) for cid, ts in sorted(state.curing_last_burped.items()) if cid
        },
        "run_counter": max(1, int(state.run_counter)),
        "current_run_metadata": run_metadata_to_dict(state.current_run_metadata),
        "current_run_phase_history": [
            phase_record_to_dict(rec) for rec in state.current_run_phase_history
        ],
        "current_run_phase_plan": {
            phase.value: int(days)
            for phase in PLAN_PHASES
            if isinstance((days := state.current_run_phase_plan.get(phase.value)), int)
            and not isinstance(days, bool)
            and 1 <= days <= 365
        },
        "harvest_ready_marked": bool(state.harvest_ready_marked),
        "harvest_slot_fired_at": dt_to_iso(state.harvest_slot_fired_at),
        "harvest_slot_active_window_end": dt_to_iso(state.harvest_slot_active_window_end),
        "current_run_snapshots": [
            snapshot_record_to_dict(rec) for rec in bound_run_snapshots(state.current_run_snapshots)
        ],
        "current_run_journal": [
            journal_entry_to_dict(item)
            for item in state.current_run_journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]
        ],
        "run_history": [run_summary_to_dict(item) for item in state.run_history[-MAX_RUN_HISTORY:]],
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

    phase = parse_enum(GrowthPhase, raw.get("active_phase"), default_phase)
    mode = parse_enum(OperatingMode, raw.get("operating_mode"), default_mode)
    counters = parse_persistent_counters(raw.get("counters"))
    run_history, phase_history, current_snapshots, current_journal = parse_run_collections(raw)
    run_counter = parse_run_counter(raw.get("run_counter"), run_history)

    raw_date = raw.get("daily_budget_date")
    budget_date = raw_date if isinstance(raw_date, str) and raw_date else None
    raw_recipe = raw.get("custom_recipe_subentry_id")
    recipe_id = raw_recipe if isinstance(raw_recipe, str) and raw_recipe else None

    zones_map, holds_map, excluded_map, curing_burped_map = _parse_runtime_maps(raw)
    current_meta = run_metadata_from_dict(raw.get("current_run_metadata"))

    return state_cls(
        active_phase=phase,
        custom_recipe_subentry_id=recipe_id,
        operating_mode=mode,
        counters=counters,
        daily_budget_date=budget_date,
        maintenance_pause_until=iso_to_dt(raw.get("maintenance_pause_until")),
        inspection_light_until=iso_to_dt(raw.get("inspection_light_until")),
        manual_holds=holds_map,
        excluded_actuators=excluded_map,
        flower_started_at=iso_to_dt(raw.get("flower_started_at")),
        completed_flower_days=max(0, int(non_negative_float(raw.get("completed_flower_days")))),
        irrigation_zones=zones_map,
        curing_last_burped=curing_burped_map,
        run_counter=run_counter,
        current_run_metadata=current_meta,
        current_run_phase_history=phase_history,
        current_run_phase_plan=parse_phase_plan(raw.get("current_run_phase_plan")),
        harvest_ready_marked=bool(raw.get("harvest_ready_marked", False)),
        harvest_slot_fired_at=iso_to_dt(raw.get("harvest_slot_fired_at")),
        harvest_slot_active_window_end=iso_to_dt(raw.get("harvest_slot_active_window_end")),
        current_run_snapshots=current_snapshots,
        current_run_journal=current_journal,
        run_history=run_history,
    )


def _zone_state_to_dict(state: IrrigationZonePersistentState) -> dict[str, Any]:
    return {
        "daily_runtime_seconds": finite_round(state.daily_runtime_seconds, 3),
        "pulse_started_at": dt_to_iso(state.pulse_started_at),
        "pulse_target_seconds": finite_optional_round(state.pulse_target_seconds, 3),
        "pulse_is_manual": state.pulse_is_manual,
        "soak_until": dt_to_iso(state.soak_until),
        "last_completed_watering_at": dt_to_iso(state.last_completed_watering_at),
        "cycle_baseline_vwc_pct": finite_optional_round(state.cycle_baseline_vwc_pct, 2),
        "pulses_in_current_cycle": state.pulses_in_current_cycle,
        "locked_status": state.locked_status.value if state.locked_status is not None else None,
        "manual_pulse_requested": state.manual_pulse_requested,
    }


def _zone_state_from_dict(raw: dict[str, Any]) -> IrrigationZonePersistentState:
    baseline = optional_float(raw.get("cycle_baseline_vwc_pct"))
    raw_target = optional_float(raw.get("pulse_target_seconds"))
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
        daily_runtime_seconds=non_negative_float(raw.get("daily_runtime_seconds")),
        pulse_started_at=iso_to_dt(raw.get("pulse_started_at")),
        pulse_target_seconds=pulse_target,
        pulse_is_manual=bool(raw.get("pulse_is_manual", False)),
        soak_until=iso_to_dt(raw.get("soak_until")),
        last_completed_watering_at=iso_to_dt(raw.get("last_completed_watering_at")),
        cycle_baseline_vwc_pct=baseline,
        pulses_in_current_cycle=non_negative_int(raw.get("pulses_in_current_cycle")),
        locked_status=locked,
        manual_pulse_requested=bool(raw.get("manual_pulse_requested", False)),
    )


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
            parsed_until = iso_to_dt(raw_until)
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
            elif (parsed_excl := iso_to_dt(raw_until)) is not None:
                excluded_map[act_id] = parsed_excl

    curing_burped_map: dict[str, datetime] = {}
    if isinstance(raw_burped := raw.get("curing_last_burped"), dict):
        for cid, raw_ts in raw_burped.items():
            parsed_ts = iso_to_dt(raw_ts)
            if isinstance(cid, str) and cid and parsed_ts is not None:
                curing_burped_map[cid] = parsed_ts

    return zones_map, holds_map, excluded_map, curing_burped_map
