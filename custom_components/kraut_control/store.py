"""Versioned Home Assistant Store persistence for KrautControl runtime state (ADR-5)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    DEFAULT_STORAGE_SAVE_DELAY_SECONDS,
    DOMAIN,
    JOURNAL_CATEGORIES,
    JOURNAL_CATEGORY_NOTE,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_JOURNAL_TEXT_LENGTH,
    MAX_RUN_HISTORY,
    MAX_SNAPSHOTS_PER_RUN,
    STORAGE_MINOR_VERSION,
    STORAGE_VERSION,
)
from .engine.irrigation import IrrigationZonePersistentState, IrrigationZoneStatus
from .engine.models import (
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    UnmetDemandCounters,
)

_LOCKED_ZONE_STATUSES: frozenset[IrrigationZoneStatus] = frozenset(
    {
        IrrigationZoneStatus.LOCKED_LEAK,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
    }
)


@dataclass(frozen=True, slots=True)
class RunSnapshotRecord:
    """Single camera JPEG snapshot captured during a grow run."""

    captured_at: datetime
    file_path: str
    run_day: int
    phase: str
    phase_day: int
    slot_key: str | None = None
    canopy_temp_c: float | None = None
    canopy_rh_pct: float | None = None
    leaf_vpd_kpa: float | None = None


@dataclass(frozen=True, slots=True)
class RunJournalEntry:
    """Single timestamped grower journal note recorded during a grow run."""

    entry_id: str
    timestamp_utc: datetime
    run_day: int
    phase: str
    phase_day: int
    category: str
    text: str
    canopy_temp_c: float | None = None
    canopy_rh_pct: float | None = None
    leaf_vpd_kpa: float | None = None
    snapshot_path: str | None = None
    burped_container_ids: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class PhaseRecord:
    """Single lifecycle phase segment recorded during a grow run."""

    phase: str
    started_at: datetime
    ended_at: datetime | None = None
    duration_days: int | None = None
    custom_recipe_name: str | None = None


@dataclass(frozen=True, slots=True)
class RunMetadata:
    """Optional cultivar, genetics, substrate, and yield metadata for a grow run."""

    run_name: str | None = None
    cultivar: str | None = None
    breeder: str | None = None
    genetics_type: str | None = None
    plant_count: int | None = None
    substrate_note: str | None = None
    dry_yield_grams: float | None = None


def compute_yield_grams_per_kwh(
    dry_yield_grams: float | None,
    total_energy_kwh: float | None,
) -> float | None:
    """Return yield efficiency in ``g/kWh`` when both dry yield and energy are positive."""
    if (
        dry_yield_grams is None
        or total_energy_kwh is None
        or not math.isfinite(dry_yield_grams)
        or not math.isfinite(total_energy_kwh)
        or dry_yield_grams <= 0.0
        or total_energy_kwh <= 0.0
    ):
        return None
    return round(dry_yield_grams / total_energy_kwh, 3)


@dataclass(frozen=True, slots=True)
class LastRunSummary:
    """Archived summary of a completed grow run (also stored in ``run_history``)."""

    finished_at: datetime
    total_days: int
    flower_days: int
    total_energy_kwh: float
    average_stability_score: float | None = None
    run_id: str = "run-001"
    run_number: int = 1
    run_name: str | None = None
    genetics_type: str | None = None
    cultivar: str | None = None
    breeder: str | None = None
    plant_count: int | None = None
    substrate_note: str | None = None
    dry_yield_grams: float | None = None
    started_at: datetime | None = None
    electricity_price_per_kwh: float | None = None
    estimated_cost: float | None = None
    currency: str | None = None
    phase_history: tuple[PhaseRecord, ...] = ()
    drying_days: int | None = None
    drying_energy_kwh: float | None = None
    drying_finished_at: datetime | None = None
    notes: str | None = None
    export_path: str | None = None
    snapshots: tuple[RunSnapshotRecord, ...] = ()
    timelapse_path: str | None = None
    journal: tuple[RunJournalEntry, ...] = ()

    @property
    def metadata(self) -> RunMetadata:
        """Return structured metadata view for this archived run."""
        return RunMetadata(
            run_name=self.run_name,
            cultivar=self.cultivar,
            breeder=self.breeder,
            genetics_type=self.genetics_type,
            plant_count=self.plant_count,
            substrate_note=self.substrate_note,
            dry_yield_grams=self.dry_yield_grams,
        )

    @property
    def yield_grams_per_kwh(self) -> float | None:
        """Return dry yield efficiency in ``g/kWh`` when yield and energy are positive."""
        return compute_yield_grams_per_kwh(self.dry_yield_grams, self.total_energy_kwh)


@dataclass(slots=True)
class StoredGrowboxState:
    """Mutable coordinator persistence envelope backed by ``KrautControlStore``."""

    active_phase: GrowthPhase = GrowthPhase.EARLY_VEG
    custom_recipe_subentry_id: str | None = None
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT
    counters: PersistentCounters = field(default_factory=PersistentCounters)
    daily_budget_date: str | None = None
    maintenance_pause_until: datetime | None = None
    inspection_light_until: datetime | None = None
    manual_holds: dict[str, datetime] = field(default_factory=dict)
    excluded_actuators: dict[str, datetime | None] = field(default_factory=dict)
    flower_started_at: datetime | None = None
    completed_flower_days: int = 0
    irrigation_zones: dict[str, IrrigationZonePersistentState] = field(default_factory=dict)
    curing_last_burped: dict[str, datetime] = field(default_factory=dict)
    run_counter: int = 1
    current_run_name: str | None = None
    current_run_metadata: RunMetadata = field(default_factory=RunMetadata)
    current_run_phase_history: list[PhaseRecord] = field(default_factory=list)
    current_run_snapshots: list[RunSnapshotRecord] = field(default_factory=list)
    current_run_journal: list[RunJournalEntry] = field(default_factory=list)
    run_history: list[LastRunSummary] = field(default_factory=list)
    last_run_summary: LastRunSummary | None = None

    @property
    def current_run_id(self) -> str:
        """Return the stable identifier for the active grow run (e.g. ``run-001``)."""
        return f"run-{max(1, self.run_counter):03d}"

    def append_run_snapshot(self, record: RunSnapshotRecord) -> None:
        """Append ``record`` to bounded ``current_run_snapshots``."""
        self.current_run_snapshots.append(record)
        if len(self.current_run_snapshots) > MAX_SNAPSHOTS_PER_RUN:
            self.current_run_snapshots = self.current_run_snapshots[-MAX_SNAPSHOTS_PER_RUN:]

    def append_journal_entry(self, entry: RunJournalEntry) -> None:
        """Append ``entry`` to bounded ``current_run_journal``."""
        self.current_run_journal.append(entry)
        if len(self.current_run_journal) > MAX_JOURNAL_ENTRIES_PER_RUN:
            self.current_run_journal = self.current_run_journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]

    def append_archived_run(self, summary: LastRunSummary) -> None:
        """Append ``summary`` to bounded ``run_history`` and sync ``last_run_summary``."""
        self.run_history.append(summary)
        if len(self.run_history) > MAX_RUN_HISTORY:
            self.run_history = self.run_history[-MAX_RUN_HISTORY:]
        self.last_run_summary = summary

    def update_latest_archived_run(self, summary: LastRunSummary) -> None:
        """Replace the most recently archived run in ``run_history`` and ``last_run_summary``."""
        if self.run_history:
            self.run_history[-1] = summary
        else:
            self.run_history.append(summary)
        self.last_run_summary = summary

    def update_archived_run(self, summary: LastRunSummary) -> bool:
        """Replace matching archived run by ``run_id`` and keep ``last_run_summary`` in sync."""
        target_id = summary.run_id.lower()
        for idx, existing in enumerate(self.run_history):
            if existing.run_id.lower() == target_id:
                self.run_history[idx] = summary
                if idx == len(self.run_history) - 1 or (
                    self.last_run_summary is not None
                    and self.last_run_summary.run_id.lower() == target_id
                ):
                    self.last_run_summary = summary
                return True
        if self.last_run_summary is not None and self.last_run_summary.run_id.lower() == target_id:
            self.run_history.append(summary)
            self.last_run_summary = summary
            return True
        return False

    def to_dict(self) -> dict[str, Any]:
        """Serialize runtime state into a JSON-compatible dictionary."""
        # Mirror last_run_summary and current_run_name for compatibility with older v1.x stores.
        latest_summary = self.last_run_summary or (
            self.run_history[-1] if self.run_history else None
        )
        history_list = self.run_history or ([latest_summary] if latest_summary is not None else [])
        resolved_run_name = (
            self.current_run_name
            if self.current_run_name is not None
            else self.current_run_metadata.run_name
        )
        return {
            "active_phase": self.active_phase.value,
            "custom_recipe_subentry_id": self.custom_recipe_subentry_id,
            "operating_mode": self.operating_mode.value,
            "run_started_at": _dt_to_iso(self.counters.run_started_at),
            "phase_started_at": _dt_to_iso(self.counters.phase_started_at),
            "flower_started_at": _dt_to_iso(self.flower_started_at),
            "completed_flower_days": max(0, int(self.completed_flower_days)),
            "accumulated_dli_mol_m2_d": _finite_round(self.counters.accumulated_dli_mol_m2_d, 4),
            "daily_irrigation_seconds": {
                zone_id: _finite_round(seconds, 3)
                for zone_id, seconds in self.counters.daily_irrigation_seconds
                if zone_id
            },
            "carbon_filter_wear_hours": _finite_round(self.counters.carbon_filter_wear_hours, 4),
            "energy_kwh_current_run": _finite_round(self.counters.energy_kwh_current_run, 5),
            "lifetime_energy_kwh": _finite_round(self.counters.lifetime_energy_kwh, 5),
            "pi_integral_error": _finite_round(self.counters.pi_integral_error, 4),
            "drying_equilibrium_hours": _finite_round(self.counters.drying_equilibrium_hours, 4),
            "last_door_open_utc": _dt_to_iso(self.counters.last_door_open_utc),
            "last_tick_utc": _dt_to_iso(self.counters.last_tick_utc),
            "stability_score_ema": _finite_round(
                self.counters.stability_score_ema, 2, fallback=100.0
            ),
            "run_stability_sum_hours": _finite_round(self.counters.run_stability_sum_hours, 4),
            "run_stability_hours": _finite_round(self.counters.run_stability_hours, 4),
            "ppfd_target_dim_pct": _finite_optional_round(self.counters.ppfd_target_dim_pct, 2),
            "thermal_shutoff_latched": bool(self.counters.thermal_shutoff_latched),
            "unmet_demand": {
                "observed_hours": _finite_round(self.counters.unmet_demand.observed_hours, 4),
                "unmet_dehumidify_hours": _finite_round(
                    self.counters.unmet_demand.unmet_dehumidify_hours, 4
                ),
                "unmet_humidify_hours": _finite_round(
                    self.counters.unmet_demand.unmet_humidify_hours, 4
                ),
                "unmet_heating_hours": _finite_round(
                    self.counters.unmet_demand.unmet_heating_hours, 4
                ),
                "unmet_cooling_hours": _finite_round(
                    self.counters.unmet_demand.unmet_cooling_hours, 4
                ),
            },
            "daily_budget_date": self.daily_budget_date,
            "maintenance_pause_until": _dt_to_iso(self.maintenance_pause_until),
            "inspection_light_until": _dt_to_iso(self.inspection_light_until),
            "manual_holds": {
                act_id: _dt_to_iso(until) for act_id, until in sorted(self.manual_holds.items())
            },
            "excluded_actuators": {
                act_id: _dt_to_iso(until)
                for act_id, until in sorted(self.excluded_actuators.items())
            },
            "irrigation_zones": {
                zone_id: _zone_state_to_dict(z_state)
                for zone_id, z_state in sorted(self.irrigation_zones.items())
                if zone_id
            },
            "curing_last_burped": {
                cid: _dt_to_iso(ts) for cid, ts in sorted(self.curing_last_burped.items()) if cid
            },
            "run_counter": max(1, int(self.run_counter)),
            "current_run_name": resolved_run_name,
            "current_run_metadata": _run_metadata_to_dict(
                replace(self.current_run_metadata, run_name=resolved_run_name)
            ),
            "current_run_phase_history": [
                _phase_record_to_dict(rec) for rec in self.current_run_phase_history
            ],
            "current_run_snapshots": [
                _snapshot_record_to_dict(rec)
                for rec in self.current_run_snapshots[-MAX_SNAPSHOTS_PER_RUN:]
            ],
            "current_run_journal": [
                _journal_entry_to_dict(item)
                for item in self.current_run_journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]
            ],
            "run_history": [_run_summary_to_dict(item) for item in history_list[-MAX_RUN_HISTORY:]],
            "last_run_summary": (
                _run_summary_to_dict(latest_summary) if latest_summary is not None else None
            ),
        }

    @classmethod
    def from_dict(
        cls,
        raw: dict[str, Any] | None,
        *,
        default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
        default_mode: OperatingMode = OperatingMode.AUTOPILOT,
    ) -> StoredGrowboxState:
        """Deserialize persisted state safely, falling back on invalid or missing fields."""
        if not isinstance(raw, dict):
            return cls(active_phase=default_phase, operating_mode=default_mode)

        phase = _parse_enum(GrowthPhase, raw.get("active_phase"), default_phase)
        mode = _parse_enum(OperatingMode, raw.get("operating_mode"), default_mode)
        counters = _parse_persistent_counters(raw)
        run_history, last_run, phase_history, current_snapshots, current_journal = (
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
        resolved_run_name = (
            parsed_meta.run_name if parsed_meta.run_name is not None else raw_run_name
        )
        resolved_meta = replace(parsed_meta, run_name=resolved_run_name)

        return cls(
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
            completed_flower_days=max(
                0, int(_non_negative_float(raw.get("completed_flower_days")))
            ),
            irrigation_zones=zones_map,
            curing_last_burped=curing_burped_map,
            run_counter=run_counter,
            current_run_name=resolved_run_name,
            current_run_metadata=resolved_meta,
            current_run_phase_history=phase_history,
            current_run_snapshots=current_snapshots,
            current_run_journal=current_journal,
            run_history=run_history,
            last_run_summary=last_run,
        )


class KrautControlStore:
    """Atomic, versioned ``Store`` wrapper scoped to a single growbox ``ConfigEntry``."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        # Minor bumps skip HA's _async_migrate_func; from_dict() handles schema drift safely.
        self._store: Store[dict[str, Any]] = Store(
            hass,
            STORAGE_VERSION,
            f"{DOMAIN}.{entry_id}",
            minor_version=STORAGE_MINOR_VERSION,
        )

    @property
    def key(self) -> str:
        """Return the underlying storage key."""
        return self._store.key

    async def async_load(
        self,
        *,
        default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
        default_mode: OperatingMode = OperatingMode.AUTOPILOT,
    ) -> StoredGrowboxState:
        """Load persisted growbox runtime state or initialize clean defaults."""
        raw = await self._store.async_load()
        return StoredGrowboxState.from_dict(
            raw,
            default_phase=default_phase,
            default_mode=default_mode,
        )

    async def async_save(self, state: StoredGrowboxState) -> None:
        """Persist growbox runtime state atomically."""
        await self._store.async_save(state.to_dict())

    def async_delay_save(
        self,
        state: StoredGrowboxState,
        *,
        delay: float = DEFAULT_STORAGE_SAVE_DELAY_SECONDS,
    ) -> None:
        """Schedule a debounced atomic save for routine coordinator ticks."""
        # Pass bound to_dict callable so HA serializes latest state at flush time, not now.
        self._store.async_delay_save(state.to_dict, delay=delay)

    async def async_remove(self) -> None:
        """Delete the persisted storage file when the config entry is removed."""
        await self._store.async_remove()


def _finite_round(value: float, ndigits: int, *, fallback: float = 0.0) -> float:
    return round(value, ndigits) if math.isfinite(value) else fallback


def _finite_optional_round(value: float | None, ndigits: int) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(value, ndigits)


def _dt_to_iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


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
    return {
        "phase": rec.phase,
        "started_at": _dt_to_iso(rec.started_at),
        "ended_at": _dt_to_iso(rec.ended_at),
        "duration_days": rec.duration_days,
        "custom_recipe_name": rec.custom_recipe_name,
    }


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
    )


def _snapshot_record_to_dict(rec: RunSnapshotRecord) -> dict[str, Any]:
    return {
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


def _snapshot_record_from_dict(raw: Any) -> RunSnapshotRecord | None:
    if not isinstance(raw, dict):
        return None
    captured_at = _iso_to_dt(raw.get("captured_at"))
    file_path = _optional_str(raw.get("file_path"))
    phase = _optional_str(raw.get("phase"))
    if captured_at is None or file_path is None or phase is None:
        return None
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
    )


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
    raw_cids = raw.get("burped_container_ids")
    burped_ids: tuple[str, ...] = (
        tuple(dict.fromkeys(cid for item in raw_cids if (cid := _optional_str(item)) is not None))
        if isinstance(raw_cids, list)
        else ()
    )
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=ts,
        run_day=max(1, _non_negative_int(raw.get("run_day"))),
        phase=phase,
        phase_day=max(1, _non_negative_int(raw.get("phase_day"))),
        category=category,
        text=text[:MAX_JOURNAL_TEXT_LENGTH],
        canopy_temp_c=_optional_float(raw.get("canopy_temp_c")),
        canopy_rh_pct=_optional_float(raw.get("canopy_rh_pct")),
        leaf_vpd_kpa=_optional_float(raw.get("leaf_vpd_kpa")),
        snapshot_path=_optional_str(raw.get("snapshot_path")),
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


def _run_metadata_to_dict(meta: RunMetadata) -> dict[str, Any]:
    return {
        "run_name": meta.run_name,
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "genetics_type": meta.genetics_type,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": _finite_optional_round(meta.dry_yield_grams, 2),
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
    )


def _run_summary_to_dict(summary: LastRunSummary) -> dict[str, Any]:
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
        "drying_days": summary.drying_days,
        "drying_energy_kwh": _finite_optional_round(summary.drying_energy_kwh, 4),
        "drying_finished_at": _dt_to_iso(summary.drying_finished_at),
        "notes": summary.notes,
        "export_path": summary.export_path,
        "snapshots": [
            _snapshot_record_to_dict(rec) for rec in summary.snapshots[-MAX_SNAPSHOTS_PER_RUN:]
        ],
        "timelapse_path": summary.timelapse_path,
        "journal": [
            _journal_entry_to_dict(item) for item in summary.journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]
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
        if len(snapshots) > MAX_SNAPSHOTS_PER_RUN:
            snapshots = snapshots[-MAX_SNAPSHOTS_PER_RUN:]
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
        started_at=_iso_to_dt(raw.get("started_at")),
        electricity_price_per_kwh=_optional_non_negative_float(
            raw.get("electricity_price_per_kwh")
        ),
        estimated_cost=_optional_non_negative_float(raw.get("estimated_cost")),
        currency=_optional_str(raw.get("currency")),
        phase_history=tuple(phases),
        drying_days=_optional_non_negative_int(raw.get("drying_days")),
        drying_energy_kwh=_optional_non_negative_float(raw.get("drying_energy_kwh")),
        drying_finished_at=_iso_to_dt(raw.get("drying_finished_at")),
        notes=_optional_str(raw.get("notes")),
        export_path=_optional_str(raw.get("export_path")),
        snapshots=tuple(snapshots),
        timelapse_path=_optional_str(raw.get("timelapse_path")),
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

    raw_unmet = raw.get("unmet_demand")
    unmet = (
        UnmetDemandCounters(
            observed_hours=_non_negative_float(raw_unmet.get("observed_hours")),
            unmet_dehumidify_hours=_non_negative_float(raw_unmet.get("unmet_dehumidify_hours")),
            unmet_humidify_hours=_non_negative_float(raw_unmet.get("unmet_humidify_hours")),
            unmet_heating_hours=_non_negative_float(raw_unmet.get("unmet_heating_hours")),
            unmet_cooling_hours=_non_negative_float(raw_unmet.get("unmet_cooling_hours")),
        )
        if isinstance(raw_unmet, dict)
        else UnmetDemandCounters()
    )

    return PersistentCounters(
        run_started_at=_iso_to_dt(raw.get("run_started_at")),
        phase_started_at=_iso_to_dt(raw.get("phase_started_at")),
        accumulated_dli_mol_m2_d=_non_negative_float(raw.get("accumulated_dli_mol_m2_d")),
        daily_irrigation_seconds=irrig_pairs,
        carbon_filter_wear_hours=_non_negative_float(raw.get("carbon_filter_wear_hours")),
        energy_kwh_current_run=_non_negative_float(raw.get("energy_kwh_current_run")),
        lifetime_energy_kwh=_non_negative_float(raw.get("lifetime_energy_kwh")),
        pi_integral_error=_signed_float(raw.get("pi_integral_error")),
        drying_equilibrium_hours=_non_negative_float(raw.get("drying_equilibrium_hours")),
        last_door_open_utc=_iso_to_dt(raw.get("last_door_open_utc")),
        last_tick_utc=_iso_to_dt(raw.get("last_tick_utc")),
        stability_score_ema=_bounded_float(raw.get("stability_score_ema"), 100.0, 0.0, 100.0),
        run_stability_sum_hours=_non_negative_float(raw.get("run_stability_sum_hours")),
        run_stability_hours=_non_negative_float(raw.get("run_stability_hours")),
        ppfd_target_dim_pct=ppfd_dim,
        thermal_shutoff_latched=bool(raw.get("thermal_shutoff_latched", False)),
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
    if len(current_snapshots) > MAX_SNAPSHOTS_PER_RUN:
        current_snapshots = current_snapshots[-MAX_SNAPSHOTS_PER_RUN:]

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
