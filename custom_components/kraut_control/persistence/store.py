"""Versioned Home Assistant Store persistence for KrautControl runtime state (ADR-5)."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Any, Literal

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from ..const import (
    DEFAULT_STORAGE_SAVE_DELAY_SECONDS,
    DOMAIN,
    HARVEST_SLOT_ANY_TIME,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_RUN_HISTORY,
    MAX_SNAPSHOTS_PER_RUN,
    STORAGE_MINOR_VERSION,
    STORAGE_VERSION,
)
from ..engine.irrigation import IrrigationZonePersistentState
from ..engine.models import (
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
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
    camera_id: str | None = None
    camera_label: str | None = None
    note: str | None = None
    starred: bool = False
    exclude_from_timelapse: bool = False
    source: Literal["camera", "upload"] = "camera"


_UPLOAD_BUCKET_KEY = "__upload__"


def partition_bounded_snapshots(
    snapshots: Sequence[RunSnapshotRecord],
    *,
    max_per_camera: int = MAX_SNAPSHOTS_PER_RUN,
    primary_camera_id: str | None = None,
) -> tuple[list[RunSnapshotRecord], list[RunSnapshotRecord]]:
    """Partition snapshots into ``(kept, evicted)`` bounded per camera and upload bucket."""
    if max_per_camera <= 0:
        return [], list(snapshots)
    # Infer a deterministic primary camera when omitted (e.g. codec/lifecycle) so legacy
    # camera_id=None camera snapshots bucket identically everywhere.
    resolved_primary = primary_camera_id
    if resolved_primary is None:
        resolved_primary = next(
            (rec.camera_id for rec in snapshots if rec.source == "camera" and rec.camera_id),
            None,
        )
    # Walk from newest to oldest so each bucket keeps its most recent max_per_camera items
    # while preserving original chronological order across all buckets.
    counts: dict[str, int] = {}
    kept_reversed: list[RunSnapshotRecord] = []
    evicted_reversed: list[RunSnapshotRecord] = []
    for rec in reversed(snapshots):
        bucket = (
            _UPLOAD_BUCKET_KEY
            if rec.source == "upload"
            else (rec.camera_id or resolved_primary or "")
        )
        cur = counts.get(bucket, 0)
        if cur < max_per_camera:
            counts[bucket] = cur + 1
            kept_reversed.append(rec)
        else:
            evicted_reversed.append(rec)
    kept_reversed.reverse()
    evicted_reversed.reverse()
    return kept_reversed, evicted_reversed


def bound_run_snapshots(
    snapshots: Sequence[RunSnapshotRecord],
    *,
    max_per_camera: int = MAX_SNAPSHOTS_PER_RUN,
    primary_camera_id: str | None = None,
) -> list[RunSnapshotRecord]:
    """Bound snapshots chronologically to ``max_per_camera`` per camera (and upload bucket)."""
    kept, _evicted = partition_bounded_snapshots(
        snapshots,
        max_per_camera=max_per_camera,
        primary_camera_id=primary_camera_id,
    )
    return kept


@dataclass(frozen=True, slots=True)
class AiJournalMetadata:
    """Hashable provenance metadata for an AI-generated journal entry."""

    source: str = "ai"
    ai_task_entity: str | None = None
    language: str | None = None
    focus: str | None = None
    included_sections: tuple[str, ...] = ()
    camera_attached: bool = False
    user_photos_attached: int = 0
    turn_count: int = 1


@dataclass(frozen=True, slots=True)
class TrichomeReading:
    """Hashable structured trichome maturity reading in percent (sum == 100)."""

    clear_pct: int
    cloudy_pct: int
    amber_pct: int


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
    body: str | None = None
    ai_metadata: AiJournalMetadata | None = None
    trichome_reading: TrichomeReading | None = None
    canopy_temp_c: float | None = None
    canopy_rh_pct: float | None = None
    leaf_vpd_kpa: float | None = None
    snapshot_paths: tuple[str, ...] = ()
    burped_container_ids: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        cleaned_paths = tuple(
            dict.fromkeys(
                p.strip() for p in self.snapshot_paths if isinstance(p, str) and p.strip()
            )
        )
        object.__setattr__(self, "snapshot_paths", cleaned_paths)

    def with_snapshot_paths(self, paths: Sequence[str]) -> RunJournalEntry:
        """Return a copy with ``snapshot_paths`` updated and deduplicated."""
        cleaned = tuple(dict.fromkeys(p.strip() for p in paths if isinstance(p, str) and p.strip()))
        return replace(self, snapshot_paths=cleaned)


@dataclass(frozen=True, slots=True)
class PhaseRecord:
    """Single lifecycle phase segment recorded during a grow run."""

    phase: str
    started_at: datetime
    ended_at: datetime | None = None
    duration_days: int | None = None
    custom_recipe_name: str | None = None
    energy_kwh: float | None = None


@dataclass(frozen=True, slots=True)
class RunMetadata:
    """Optional cultivar, genetics, substrate, harvest-target, and yield metadata for a run."""

    run_name: str | None = None
    cultivar: str | None = None
    breeder: str | None = None
    genetics_type: str | None = None
    plant_count: int | None = None
    substrate_note: str | None = None
    dry_yield_grams: float | None = None
    expected_harvest_day: int | None = None
    harvest_slot_preference: str = HARVEST_SLOT_ANY_TIME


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
    metadata: RunMetadata = field(default_factory=RunMetadata)
    started_at: datetime | None = None
    electricity_price_per_kwh: float | None = None
    estimated_cost: float | None = None
    currency: str | None = None
    phase_history: tuple[PhaseRecord, ...] = ()
    role_energy_kwh: tuple[tuple[str, float], ...] = ()
    drying_days: int | None = None
    drying_energy_kwh: float | None = None
    drying_finished_at: datetime | None = None
    notes: str | None = None
    export_path: str | None = None
    snapshots: tuple[RunSnapshotRecord, ...] = ()
    timelapse_paths: tuple[tuple[str, str], ...] = ()
    journal: tuple[RunJournalEntry, ...] = ()

    @property
    def yield_grams_per_kwh(self) -> float | None:
        """Return dry yield efficiency in ``g/kWh`` when yield and energy are positive."""
        return compute_yield_grams_per_kwh(self.metadata.dry_yield_grams, self.total_energy_kwh)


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
    current_run_metadata: RunMetadata = field(default_factory=RunMetadata)
    current_run_phase_history: list[PhaseRecord] = field(default_factory=list)
    current_run_phase_plan: dict[str, int] = field(default_factory=dict)
    harvest_ready_marked: bool = False
    harvest_slot_fired_at: datetime | None = None
    harvest_slot_active_window_end: datetime | None = None
    current_run_snapshots: list[RunSnapshotRecord] = field(default_factory=list)
    current_run_journal: list[RunJournalEntry] = field(default_factory=list)
    run_history: list[LastRunSummary] = field(default_factory=list)

    @property
    def last_run_summary(self) -> LastRunSummary | None:
        """Read-only most recent archived run (``run_history[-1]``)."""
        return self.run_history[-1] if self.run_history else None

    @property
    def current_run_id(self) -> str:
        """Return the stable identifier for the active grow run (e.g. ``run-001``)."""
        return f"run-{max(1, self.run_counter):03d}"

    def append_run_snapshot(
        self,
        record: RunSnapshotRecord,
        *,
        primary_camera_id: str | None = None,
    ) -> list[RunSnapshotRecord]:
        """Append ``record`` to ``current_run_snapshots`` and return any evicted records."""
        self.current_run_snapshots.append(record)
        kept, evicted = partition_bounded_snapshots(
            self.current_run_snapshots,
            max_per_camera=MAX_SNAPSHOTS_PER_RUN,
            primary_camera_id=primary_camera_id,
        )
        self.current_run_snapshots = kept
        return evicted

    def append_journal_entry(self, entry: RunJournalEntry) -> None:
        """Append ``entry`` to bounded ``current_run_journal``."""
        self.current_run_journal.append(entry)
        if len(self.current_run_journal) > MAX_JOURNAL_ENTRIES_PER_RUN:
            self.current_run_journal = self.current_run_journal[-MAX_JOURNAL_ENTRIES_PER_RUN:]

    def append_archived_run(self, summary: LastRunSummary) -> None:
        """Append ``summary`` to bounded ``run_history``."""
        self.run_history.append(summary)
        if len(self.run_history) > MAX_RUN_HISTORY:
            self.run_history = self.run_history[-MAX_RUN_HISTORY:]

    def update_latest_archived_run(self, summary: LastRunSummary) -> None:
        """Replace the most recently archived run in ``run_history``."""
        if self.run_history:
            self.run_history[-1] = summary
        else:
            self.run_history.append(summary)

    def update_archived_run(self, summary: LastRunSummary) -> bool:
        """Replace the most recent archived run matching ``run_id``; return False if absent."""
        target_id = summary.run_id.lower()
        for idx in range(len(self.run_history) - 1, -1, -1):
            if self.run_history[idx].run_id.lower() == target_id:
                self.run_history[idx] = summary
                return True
        return False

    def to_dict(self) -> dict[str, Any]:
        """Serialize runtime state into a JSON-compatible dictionary."""
        from .codec import serialize_stored_state

        return serialize_stored_state(self)

    @classmethod
    def from_dict(
        cls,
        raw: dict[str, Any] | None,
        *,
        default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
        default_mode: OperatingMode = OperatingMode.AUTOPILOT,
    ) -> StoredGrowboxState:
        """Deserialize persisted state safely, falling back on invalid or missing fields."""
        from .codec import deserialize_stored_state

        return deserialize_stored_state(
            cls,
            raw,
            default_phase=default_phase,
            default_mode=default_mode,
        )


def seed_initial_run_state(
    state: StoredGrowboxState,
    *,
    phase_day: int,
    now_utc: datetime,
) -> bool:
    """Seed start timestamps and phase history on first boot or pre-history upgrades.

    Returns ``True`` when ``state`` was mutated and should be persisted immediately.
    """
    changed = False
    if state.counters.run_started_at is None or state.counters.phase_started_at is None:
        clamped_day = max(1, phase_day)
        inferred_start = now_utc - timedelta(days=clamped_day - 1)
        prev = state.counters
        state.counters = replace(
            prev,
            run_started_at=prev.run_started_at or inferred_start,
            phase_started_at=prev.phase_started_at or inferred_start,
        )
        if (
            state.active_phase
            in (GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER)
            and state.flower_started_at is None
        ):
            state.flower_started_at = state.counters.phase_started_at
        changed = True
    if not state.current_run_phase_history and state.counters.phase_started_at is not None:
        state.current_run_phase_history = [
            PhaseRecord(
                phase=state.active_phase.value,
                started_at=state.counters.phase_started_at,
            )
        ]
        changed = True
    return changed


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
