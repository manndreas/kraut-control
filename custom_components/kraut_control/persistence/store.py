"""Versioned Home Assistant Store persistence for KrautControl runtime state (ADR-5)."""

from __future__ import annotations

import logging
import math
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Any, Literal

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store

from ..const import (
    DEFAULT_STORAGE_SAVE_DELAY_SECONDS,
    DOMAIN,
    HARVEST_SLOT_ANY_TIME,
    JOURNAL_PRESET_TAGS,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TAG_LENGTH,
    MAX_JOURNAL_TAGS_PER_ENTRY,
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

_LOGGER = logging.getLogger(__name__)
_PRESET_TAG_MAP: dict[str, str] = {tag.lower(): tag for tag in JOURNAL_PRESET_TAGS}
_NON_SCHEDULED_SLOT_KEYS: frozenset[str] = frozenset(
    {"manual", "journal", "journal_upload", "ai_upload"}
)
_MIGRATED_LEGACY_SNAPSHOT_ID_RE = re.compile(r"^snap-[0-9a-f]{8}$")
MAX_PHASE_CHANGE_ENTRIES_PER_RUN = 100


def normalize_journal_tags(raw: str | Sequence[str] | None) -> tuple[str, ...]:
    """Normalize, deduplicate (case-insensitively), and bound journal tags."""
    if raw is None:
        return ()
    items: Sequence[Any] = (raw,) if isinstance(raw, str) else raw
    result: list[str] = []
    seen_lower: set[str] = set()
    for item in items:
        if not isinstance(item, str):
            continue
        cleaned = " ".join(item.split())[:MAX_JOURNAL_TAG_LENGTH].strip()
        if not cleaned:
            continue
        lowered = cleaned.lower()
        canonical = _PRESET_TAG_MAP.get(lowered, cleaned)
        key = canonical.lower()
        if key in seen_lower:
            continue
        seen_lower.add(key)
        result.append(canonical)
        if len(result) >= MAX_JOURNAL_TAGS_PER_ENTRY:
            break
    return tuple(result)


def primary_journal_tag(tags: Sequence[str]) -> str:
    """Return the first preset tag in ``tags`` for backward-compatible category fields."""
    for tag in tags:
        canonical = _PRESET_TAG_MAP.get(tag.lower())
        if canonical is not None:
            return canonical
    return JOURNAL_TAG_NOTE


@dataclass(frozen=True, slots=True)
class JournalMedia:
    """Single camera JPEG snapshot or uploaded photo attached to a journal entry."""

    file_path: str
    captured_at: datetime
    source: Literal["camera", "upload"] = "camera"
    camera_id: str | None = None
    camera_label: str | None = None
    slot_key: str | None = None
    exclude_from_timelapse: bool = False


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
    """Single unified timestamped grow-journal entry (note, snapshot, trichome, AI, phase, ...)."""

    entry_id: str
    timestamp_utc: datetime
    run_day: int
    phase: str
    phase_day: int
    tags: tuple[str, ...] = ()
    text: str = ""
    body: str | None = None
    starred: bool = False
    media: tuple[JournalMedia, ...] = ()
    ai_metadata: AiJournalMetadata | None = None
    trichome_reading: TrichomeReading | None = None
    canopy_temp_c: float | None = None
    canopy_rh_pct: float | None = None
    leaf_vpd_kpa: float | None = None
    burped_container_ids: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        normalized_tags = normalize_journal_tags(self.tags)
        object.__setattr__(self, "tags", normalized_tags)
        deduped_media: list[JournalMedia] = []
        seen_paths: set[str] = set()
        for item in self.media:
            clean_path = item.file_path.strip() if isinstance(item.file_path, str) else ""
            if not clean_path or clean_path in seen_paths:
                continue
            seen_paths.add(clean_path)
            deduped_media.append(
                item if clean_path == item.file_path else replace(item, file_path=clean_path)
            )
            if len(deduped_media) >= MAX_JOURNAL_SNAPSHOT_PATHS:
                break
        object.__setattr__(self, "media", tuple(deduped_media))

    @property
    def snapshot_paths(self) -> tuple[str, ...]:
        """Return ordered relative media paths attached to this entry."""
        return tuple(item.file_path for item in self.media)

    @property
    def category(self) -> str:
        """Return primary preset tag for backward-compatible consumers."""
        return primary_journal_tag(self.tags)

    def is_bare_scheduled_snapshot(self) -> bool:
        """Return True for untouched scheduled camera frames eligible for per-camera eviction.

        As soon as a grower adds text/body/trichomes, stars, re-tags (including clearing tags),
        or attaches extra photos, the entry graduates into the protected user-entry bucket.
        """
        if (
            self.text.strip()
            or (self.body is not None and self.body.strip())
            or self.starred
            or self.trichome_reading is not None
            or self.ai_metadata is not None
            or self.burped_container_ids
            or len(self.media) != 1
        ):
            return False
        if self.tags != (JOURNAL_TAG_SNAPSHOT,):
            return False
        m = self.media[0]
        return (
            m.source == "camera"
            and m.slot_key is not None
            and m.slot_key not in _NON_SCHEDULED_SLOT_KEYS
        )

    def with_media(self, media: Sequence[JournalMedia]) -> RunJournalEntry:
        """Return a copy with ``media`` updated and deduplicated."""
        return replace(self, media=tuple(media))


def sort_dedup_journal(entries: Sequence[RunJournalEntry]) -> list[RunJournalEntry]:
    """Deduplicate journal entries by ``entry_id`` (last write wins) and sort chronologically."""
    deduped: dict[str, RunJournalEntry] = {}
    for entry in entries:
        deduped[entry.entry_id] = entry
    return sorted(deduped.values(), key=lambda item: (item.timestamp_utc, item.entry_id))


def is_migrated_legacy_snapshot(entry: RunJournalEntry) -> bool:
    """Return True for standalone media entries created by the v1.1 -> v1.2 snapshot migration."""
    return bool(entry.media) and bool(_MIGRATED_LEGACY_SNAPSHOT_ID_RE.match(entry.entry_id))


def partition_bounded_journal(
    entries: Sequence[RunJournalEntry],
    *,
    max_user_entries: int = MAX_JOURNAL_ENTRIES_PER_RUN,
    max_auto_per_camera: int = MAX_SNAPSHOTS_PER_RUN,
    max_phase_entries: int | None = None,
    primary_camera_id: str | None = None,
) -> tuple[list[RunJournalEntry], list[RunJournalEntry]]:
    """Sort chronologically and partition into ``(kept, evicted)`` with partitioned retention.

    Retention buckets are kept independent so automated snapshots cannot evict user notes,
    note/photo churn cannot evict ``phase_change`` milestones, and legacy v1.1 non-bare
    snapshots retain their per-camera/upload allowance across reloads.
    """
    ordered = sort_dedup_journal(entries)

    resolved_primary = primary_camera_id
    if resolved_primary is None:
        # Infer a primary camera only when a single non-empty camera ID exists; guessing across
        # multiple cameras would risk merging legacy camera_id=None frames into a secondary cam.
        distinct_cams = {
            m.camera_id
            for entry in ordered
            for m in entry.media
            if m.source == "camera" and m.camera_id
        }
        if len(distinct_cams) == 1:
            resolved_primary = next(iter(distinct_cams))

    effective_max_phase = (
        max_phase_entries
        if max_phase_entries is not None
        else (0 if max_user_entries <= 0 else MAX_PHASE_CHANGE_ENTRIES_PER_RUN)
    )
    effective_max_legacy_snap = max_auto_per_camera if max_user_entries > 0 else 0

    user_count = 0
    phase_count = 0
    auto_counts: dict[str, int] = {}
    legacy_snap_counts: dict[str, int] = {}
    kept_reversed: list[RunJournalEntry] = []
    evicted_reversed: list[RunJournalEntry] = []

    for entry in reversed(ordered):
        if entry.is_bare_scheduled_snapshot():
            if max_auto_per_camera <= 0:
                evicted_reversed.append(entry)
                continue
            bucket = entry.media[0].camera_id or resolved_primary or ""
            cur = auto_counts.get(bucket, 0)
            if cur < max_auto_per_camera:
                auto_counts[bucket] = cur + 1
                kept_reversed.append(entry)
            else:
                evicted_reversed.append(entry)
        elif JOURNAL_TAG_PHASE_CHANGE in entry.tags:
            if effective_max_phase <= 0:
                evicted_reversed.append(entry)
                continue
            if phase_count < effective_max_phase:
                phase_count += 1
                kept_reversed.append(entry)
            else:
                evicted_reversed.append(entry)
        elif is_migrated_legacy_snapshot(entry):
            if effective_max_legacy_snap <= 0:
                evicted_reversed.append(entry)
                continue
            lead = entry.media[0]
            bucket = (
                "__upload__"
                if lead.source == "upload"
                else (lead.camera_id or resolved_primary or "")
            )
            cur = legacy_snap_counts.get(bucket, 0)
            if cur < effective_max_legacy_snap:
                legacy_snap_counts[bucket] = cur + 1
                kept_reversed.append(entry)
            else:
                evicted_reversed.append(entry)
        else:
            if max_user_entries <= 0:
                evicted_reversed.append(entry)
                continue
            if user_count < max_user_entries:
                user_count += 1
                kept_reversed.append(entry)
            else:
                evicted_reversed.append(entry)

    kept_reversed.reverse()
    evicted_reversed.reverse()
    return kept_reversed, evicted_reversed


def bound_run_journal(
    entries: Sequence[RunJournalEntry],
    *,
    max_user_entries: int = MAX_JOURNAL_ENTRIES_PER_RUN,
    max_auto_per_camera: int = MAX_SNAPSHOTS_PER_RUN,
    max_phase_entries: int | None = None,
    primary_camera_id: str | None = None,
) -> list[RunJournalEntry]:
    """Return chronologically sorted and retention-bounded journal entries."""
    kept, _evicted = partition_bounded_journal(
        entries,
        max_user_entries=max_user_entries,
        max_auto_per_camera=max_auto_per_camera,
        max_phase_entries=max_phase_entries,
        primary_camera_id=primary_camera_id,
    )
    return kept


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

    def append_journal_entry(
        self,
        entry: RunJournalEntry,
        *,
        primary_camera_id: str | None = None,
    ) -> list[RunJournalEntry]:
        """Append ``entry`` to ``current_run_journal`` and return any evicted entries."""
        kept, evicted = partition_bounded_journal(
            [*self.current_run_journal, entry],
            primary_camera_id=primary_camera_id,
        )
        self.current_run_journal = kept
        return evicted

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
        self._on_save: Callable[[], None] | None = None

    def set_on_save(self, callback: Callable[[], None] | None) -> None:
        """Register an optional hook invoked whenever ``async_save`` persists state."""
        self._on_save = callback

    @property
    def key(self) -> str:
        """Return the underlying storage key."""
        return self._store.key

    async def async_load(
        self,
        *,
        default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
        default_mode: OperatingMode = OperatingMode.AUTOPILOT,
        persist_migration: bool = True,
    ) -> StoredGrowboxState:
        """Load persisted growbox runtime state, auto-upgrading v1.1 journal/snapshot stores."""
        from .codec import needs_v1_2_journal_migration

        raw = await self._store.async_load()
        state = StoredGrowboxState.from_dict(
            raw,
            default_phase=default_phase,
            default_mode=default_mode,
        )
        # Persist once after migrating legacy v1.1 snapshots/phases so deletions stay durable.
        if persist_migration and isinstance(raw, dict) and needs_v1_2_journal_migration(raw):
            try:
                await self.async_save(state)
            except (OSError, HomeAssistantError) as err:
                _LOGGER.warning(
                    "Failed to persist migrated v1.2 store for %s; continuing with in-memory state: %s",
                    self._store.key,
                    err,
                )
        return state

    async def async_save(self, state: StoredGrowboxState) -> None:
        """Persist growbox runtime state atomically."""
        await self._store.async_save(state.to_dict())
        if self._on_save is not None:
            self._on_save()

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
