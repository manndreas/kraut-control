"""JSON dict codec for ``StoredGrowboxState``."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime
from typing import TYPE_CHECKING, Any, Final, cast

from ...coercion import is_strict_int, opt_str, safe_enum
from ...const import MAX_RUN_HISTORY
from ...engine.irrigation import IrrigationZonePersistentState, IrrigationZoneStatus
from ...engine.models import (
    FireShutdownLatch,
    FireShutdownOriginZone,
    GrowthPhase,
    OperatingMode,
)
from ...engine.profiles import PLAN_PHASES
from ..store import sort_dedup_journal
from .counters import parse_persistent_counters, persistent_counters_to_dict
from .primitives import (
    dt_to_iso,
    finite_optional_round,
    finite_round,
    iso_to_dt,
    non_negative_float,
    non_negative_int,
    optional_float,
    optional_non_negative_float,
)
from .runs import (
    journal_entry_to_dict,
    needs_v1_2_journal_migration,
    needs_v1_5_journal_migration,
    parse_phase_plan,
    parse_run_collections,
    parse_run_counter,
    phase_record_to_dict,
    run_metadata_from_dict,
    run_metadata_to_dict,
    run_summary_to_dict,
)

if TYPE_CHECKING:
    from ..store import StoredGrowboxState

__all__ = [
    "deserialize_stored_state",
    "needs_v1_2_journal_migration",
    "needs_v1_5_journal_migration",
    "serialize_stored_state",
]

_MIN_PHASE_PLAN_DAYS: Final = 1
_MAX_PHASE_PLAN_DAYS: Final = 365
_MIN_VWC_PCT: Final = 0.0
_MAX_VWC_PCT: Final = 100.0

_LOCKED_ZONE_STATUSES: Final[frozenset[IrrigationZoneStatus]] = frozenset(
    {
        IrrigationZoneStatus.LOCKED_LEAK,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
    }
)
_VALID_FIRE_ORIGIN_ZONES: Final[frozenset[str]] = frozenset(
    {"growbox", "lung_room", "sibling_growbox"}
)


def _clean_entity_tuple(raw: object) -> tuple[str, ...]:
    """Extract ordered, case-insensitively deduplicated non-empty entity IDs."""
    if not isinstance(raw, (list, tuple)):
        return ()
    out: list[str] = []
    seen_lower: set[str] = set()
    for item in raw:
        if (cleaned := opt_str(item)) is not None and (key := cleaned.lower()) not in seen_lower:
            seen_lower.add(key)
            out.append(cleaned)
    return tuple(out)


def _fire_shutdown_to_dict(latch: FireShutdownLatch | None) -> dict[str, Any] | None:
    """Serialize an active ``FireShutdownLatch`` or return ``None`` when inactive."""
    if latch is None or not latch.active:
        return None
    origin = latch.origin_zone if latch.origin_zone in _VALID_FIRE_ORIGIN_ZONES else None
    return {
        "active": True,
        "triggered_at_utc": dt_to_iso(latch.triggered_at_utc),
        "triggered_by_entities": list(_clean_entity_tuple(latch.triggered_by_entities)),
        "origin_zone": origin,
        "source_growbox_id": opt_str(latch.source_growbox_id),
        "room_key": opt_str(latch.room_key),
    }


def _parse_fire_shutdown(raw: object) -> FireShutdownLatch | None:
    """Parse a persisted ``FireShutdownLatch``, safely returning ``None`` when absent/malformed."""
    if not isinstance(raw, dict) or raw.get("active") is not True:
        return None
    raw_origin = opt_str(raw.get("origin_zone"))
    origin: FireShutdownOriginZone | None = (
        cast(FireShutdownOriginZone, raw_origin) if raw_origin in _VALID_FIRE_ORIGIN_ZONES else None
    )
    return FireShutdownLatch(
        active=True,
        triggered_at_utc=iso_to_dt(raw.get("triggered_at_utc")),
        triggered_by_entities=_clean_entity_tuple(raw.get("triggered_by_entities")),
        origin_zone=origin,
        source_growbox_id=opt_str(raw.get("source_growbox_id")),
        room_key=opt_str(raw.get("room_key")),
    )


def _parse_iso_date(raw: object) -> str | None:
    """Validate a canonical ``YYYY-MM-DD`` date string, or return ``None``."""
    # Strict YYYY-MM-DD prevents corrupt strings from breaking monotonic >= rollover checks.
    if not isinstance(raw, str) or len(raw) != 10 or raw[4] != "-" or raw[7] != "-":
        return None
    try:
        return date.fromisoformat(raw).isoformat()
    except ValueError:
        return None


def _valid_vwc_pct(raw: object) -> float | None:
    """Return finite VWC percentage within physical ``[0, 100]`` bounds, or ``None``."""
    val = optional_float(raw)
    if val is None or not (_MIN_VWC_PCT <= val <= _MAX_VWC_PCT):
        return None
    return val + 0.0


def _dt_map_to_dict(mapping: Mapping[str, datetime | None]) -> dict[str, str | None]:
    """Serialize a non-empty-key datetime mapping into sorted ISO-8601 strings."""
    return {key: dt_to_iso(value) for key, value in sorted(mapping.items()) if key.strip()}


def serialize_stored_state(state: StoredGrowboxState) -> dict[str, Any]:
    """Serialize ``StoredGrowboxState`` into a JSON-compatible dictionary."""
    return {
        "active_phase": state.active_phase.value,
        "custom_recipe_subentry_id": opt_str(state.custom_recipe_subentry_id),
        "operating_mode": state.operating_mode.value,
        "counters": persistent_counters_to_dict(state.counters),
        "flower_started_at": dt_to_iso(state.flower_started_at),
        "completed_flower_days": max(0, int(state.completed_flower_days)),
        "daily_budget_date": _parse_iso_date(state.daily_budget_date),
        "maintenance_pause_until": dt_to_iso(state.maintenance_pause_until),
        "inspection_light_until": dt_to_iso(state.inspection_light_until),
        "manual_holds": _dt_map_to_dict(state.manual_holds),
        "excluded_actuators": _dt_map_to_dict(state.excluded_actuators),
        "irrigation_zones": {
            zone_id: _zone_state_to_dict(z_state)
            for zone_id, z_state in sorted(state.irrigation_zones.items())
            if zone_id.strip()
        },
        "curing_last_burped": _dt_map_to_dict(state.curing_last_burped),
        "run_counter": max(1, int(state.run_counter)),
        "current_run_metadata": run_metadata_to_dict(state.current_run_metadata),
        "current_run_phase_history": [
            phase_record_to_dict(rec) for rec in state.current_run_phase_history
        ],
        "current_run_phase_plan": {
            phase.value: int(days)
            for phase in PLAN_PHASES
            if is_strict_int(days := state.current_run_phase_plan.get(phase.value))
            and _MIN_PHASE_PLAN_DAYS <= days <= _MAX_PHASE_PLAN_DAYS
        },
        "current_run_phase_actual_days": {
            phase.value: int(days)
            for phase in PLAN_PHASES
            if is_strict_int(days := state.current_run_phase_actual_days.get(phase.value))
            and _MIN_PHASE_PLAN_DAYS <= days <= _MAX_PHASE_PLAN_DAYS
        },
        "harvest_ready_marked": bool(state.harvest_ready_marked),
        "harvest_slot_fired_at": dt_to_iso(state.harvest_slot_fired_at),
        "harvest_slot_active_window_end": dt_to_iso(state.harvest_slot_active_window_end),
        "current_run_journal": [
            journal_entry_to_dict(item) for item in sort_dedup_journal(state.current_run_journal)
        ],
        "run_history": [run_summary_to_dict(item) for item in state.run_history[-MAX_RUN_HISTORY:]],
        "fire_shutdown": _fire_shutdown_to_dict(state.fire_shutdown),
    }


def deserialize_stored_state(
    state_cls: type[StoredGrowboxState],
    raw: object,
    *,
    default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
    default_mode: OperatingMode = OperatingMode.AUTOPILOT,
) -> StoredGrowboxState:
    """Deserialize persisted state safely, falling back on invalid or missing fields."""
    if not isinstance(raw, dict):
        return state_cls(active_phase=default_phase, operating_mode=default_mode)

    phase = safe_enum(GrowthPhase, raw.get("active_phase"), default_phase)
    mode = safe_enum(OperatingMode, raw.get("operating_mode"), default_mode)
    counters = parse_persistent_counters(raw.get("counters"))
    run_history, phase_history, current_journal = parse_run_collections(
        raw,
        run_started_at=counters.run_started_at,
    )
    run_counter = parse_run_counter(raw.get("run_counter"), run_history)

    return state_cls(
        active_phase=phase,
        custom_recipe_subentry_id=opt_str(raw.get("custom_recipe_subentry_id")),
        operating_mode=mode,
        counters=counters,
        daily_budget_date=_parse_iso_date(raw.get("daily_budget_date")),
        maintenance_pause_until=iso_to_dt(raw.get("maintenance_pause_until")),
        inspection_light_until=iso_to_dt(raw.get("inspection_light_until")),
        manual_holds=_parse_dt_map(raw.get("manual_holds")),
        excluded_actuators=_parse_excluded_actuators(raw.get("excluded_actuators")),
        flower_started_at=iso_to_dt(raw.get("flower_started_at")),
        completed_flower_days=non_negative_int(raw.get("completed_flower_days")),
        irrigation_zones=_parse_irrigation_zones(raw.get("irrigation_zones")),
        curing_last_burped=_parse_dt_map(raw.get("curing_last_burped")),
        run_counter=run_counter,
        current_run_metadata=run_metadata_from_dict(raw.get("current_run_metadata")),
        current_run_phase_history=phase_history,
        current_run_phase_plan=parse_phase_plan(raw.get("current_run_phase_plan")),
        current_run_phase_actual_days=parse_phase_plan(raw.get("current_run_phase_actual_days")),
        harvest_ready_marked=raw.get("harvest_ready_marked") is True,
        harvest_slot_fired_at=iso_to_dt(raw.get("harvest_slot_fired_at")),
        harvest_slot_active_window_end=iso_to_dt(raw.get("harvest_slot_active_window_end")),
        current_run_journal=current_journal,
        run_history=run_history,
        fire_shutdown=_parse_fire_shutdown(raw.get("fire_shutdown")),
    )


def _zone_state_to_dict(state: IrrigationZonePersistentState) -> dict[str, Any]:
    raw_target = finite_optional_round(state.pulse_target_seconds, 3)
    pulse_target = max(0.0, raw_target) if raw_target is not None else None
    return {
        "daily_runtime_seconds": max(0.0, finite_round(state.daily_runtime_seconds, 3)),
        "pulse_started_at": dt_to_iso(state.pulse_started_at),
        "pulse_target_seconds": pulse_target,
        # Never persist a stray manual flag without an active pulse timestamp.
        "pulse_is_manual": bool(state.pulse_is_manual and state.pulse_started_at is not None),
        "soak_until": dt_to_iso(state.soak_until),
        "last_completed_watering_at": dt_to_iso(state.last_completed_watering_at),
        "cycle_baseline_vwc_pct": finite_optional_round(
            _valid_vwc_pct(state.cycle_baseline_vwc_pct),
            2,
        ),
        "pulses_in_current_cycle": max(0, int(state.pulses_in_current_cycle)),
        "locked_status": (
            state.locked_status.value if state.locked_status in _LOCKED_ZONE_STATUSES else None
        ),
        "manual_pulse_requested": bool(state.manual_pulse_requested),
    }


def _zone_state_from_dict(raw: dict[str, Any]) -> IrrigationZonePersistentState:
    pulse_started_at = iso_to_dt(raw.get("pulse_started_at"))
    parsed_lock = safe_enum(
        IrrigationZoneStatus,
        raw.get("locked_status"),
        IrrigationZoneStatus.IDLE,
    )
    # Ignore non-lock statuses so corrupt JSON cannot wedge a zone in an invalid lock.
    locked = parsed_lock if parsed_lock in _LOCKED_ZONE_STATUSES else None

    return IrrigationZonePersistentState(
        daily_runtime_seconds=non_negative_float(raw.get("daily_runtime_seconds")),
        pulse_started_at=pulse_started_at,
        pulse_target_seconds=optional_non_negative_float(raw.get("pulse_target_seconds")),
        # Ignore stray pulse_is_manual without an active pulse so corrupt state cannot bypass
        # Standby/Drying/Curing guards.
        pulse_is_manual=raw.get("pulse_is_manual") is True and pulse_started_at is not None,
        soak_until=iso_to_dt(raw.get("soak_until")),
        last_completed_watering_at=iso_to_dt(raw.get("last_completed_watering_at")),
        cycle_baseline_vwc_pct=_valid_vwc_pct(raw.get("cycle_baseline_vwc_pct")),
        pulses_in_current_cycle=non_negative_int(raw.get("pulses_in_current_cycle")),
        locked_status=locked,
        manual_pulse_requested=raw.get("manual_pulse_requested") is True,
    )


def _parse_dt_map(raw: object) -> dict[str, datetime]:
    """Parse a mapping of non-empty string keys to UTC-aware datetimes."""
    if not isinstance(raw, dict):
        return {}
    parsed_map: dict[str, datetime] = {}
    for key, raw_ts in raw.items():
        if isinstance(key, str) and key.strip() and (parsed_ts := iso_to_dt(raw_ts)) is not None:
            parsed_map[key] = parsed_ts
    return parsed_map


def _parse_excluded_actuators(raw: object) -> dict[str, datetime | None]:
    """Parse actuator exclusions where ``None`` means indefinite exclusion."""
    if not isinstance(raw, dict):
        return {}
    excluded_map: dict[str, datetime | None] = {}
    for act_id, raw_until in raw.items():
        if not isinstance(act_id, str) or not act_id.strip():
            continue
        # None means indefinite exclusion (unlike manual_holds, which require an expiry).
        if raw_until is None:
            excluded_map[act_id] = None
        elif (parsed_excl := iso_to_dt(raw_until)) is not None:
            excluded_map[act_id] = parsed_excl
    return excluded_map


def _parse_irrigation_zones(raw: object) -> dict[str, IrrigationZonePersistentState]:
    """Parse per-zone irrigation runtime states, dropping malformed entries."""
    if not isinstance(raw, dict):
        return {}
    zones_map: dict[str, IrrigationZonePersistentState] = {}
    for zone_id, zone_payload in raw.items():
        if isinstance(zone_id, str) and zone_id.strip() and isinstance(zone_payload, dict):
            zones_map[zone_id] = _zone_state_from_dict(zone_payload)
    return zones_map
