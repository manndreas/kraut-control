"""Versioned Home Assistant Store persistence for KrautControl runtime state (ADR-5)."""

from __future__ import annotations

import logging
import math
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from types import MappingProxyType
from typing import Any, Final, Literal

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store

from ..coercion import ensure_utc, is_finite_number
from ..const import (
    DEFAULT_STORAGE_SAVE_DELAY_SECONDS,
    DOMAIN,
    HARVEST_SLOT_ANY_TIME,
    JOURNAL_PRESET_TAGS,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    MAX_CUTTINGS_COUNT,
    MAX_JOURNAL_CONTENT_LENGTH,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TAG_LENGTH,
    MAX_JOURNAL_TAGS_PER_ENTRY,
    MAX_JOURNAL_TITLE_LENGTH,
    MAX_RUN_HISTORY,
    MAX_SNAPSHOTS_PER_RUN,
    STORAGE_MINOR_VERSION,
    STORAGE_VERSION,
)
from ..engine.irrigation import IrrigationZonePersistentState
from ..engine.models import (
    FireShutdownLatch,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    RunType,
)

_LOGGER = logging.getLogger(__name__)
_PRESET_TAG_MAP: Final[Mapping[str, str]] = MappingProxyType(
    {tag.lower(): tag for tag in JOURNAL_PRESET_TAGS}
)
_NON_SCHEDULED_SLOT_KEYS: Final[frozenset[str]] = frozenset(
    {"manual", "journal", "journal_upload", "ai_upload"}
)
_MIGRATED_LEGACY_SNAPSHOT_ID_RE: Final[re.Pattern[str]] = re.compile(r"snap-[0-9a-f]{8}")
_FLOWER_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER}
)
MAX_PHASE_CHANGE_ENTRIES_PER_RUN: Final = 100


def normalize_cuttings_count(raw: object) -> int | None:
    """Return a validated integer cuttings count in ``1..MAX_CUTTINGS_COUNT``, else ``None``."""
    if isinstance(raw, bool) or not isinstance(raw, int):
        return None
    return raw if 1 <= raw <= MAX_CUTTINGS_COUNT else None


def normalize_journal_title(raw: object) -> str | None:
    """Normalize an optional single-line journal title, collapsing whitespace and bounding length."""
    if not isinstance(raw, str):
        return None
    collapsed = " ".join(raw.split())[:MAX_JOURNAL_TITLE_LENGTH].strip()
    return collapsed if collapsed else None


def normalize_journal_content(raw: object) -> str:
    """Normalize journal Markdown content, preserving line breaks and bounding length."""
    if not isinstance(raw, str):
        return ""
    return raw.strip()[:MAX_JOURNAL_CONTENT_LENGTH].rstrip()


def normalize_journal_tags(raw: str | Sequence[str] | None) -> tuple[str, ...]:
    """Normalize, deduplicate (case-insensitively), and bound journal tags."""
    if isinstance(raw, str):
        items: Sequence[object] = (raw,)
    elif isinstance(raw, Sequence) and not isinstance(raw, (bytes, bytearray)):
        items = raw
    else:
        return ()
    result: list[str] = []
    seen_lower: set[str] = set()
    for item in items:
        if not isinstance(item, str):
            continue
        cleaned = " ".join(item.split())[:MAX_JOURNAL_TAG_LENGTH].strip()
        if not cleaned:
            continue
        lowered = cleaned.lower()
        if lowered in seen_lower:
            continue
        seen_lower.add(lowered)
        result.append(_PRESET_TAG_MAP.get(lowered, cleaned))
        if len(result) >= MAX_JOURNAL_TAGS_PER_ENTRY:
            break
    return tuple(result)


def primary_journal_tag(tags: Sequence[str]) -> str:
    """Return the first preset tag in ``tags`` for backward-compatible category fields."""
    for tag in tags:
        canonical = _PRESET_TAG_MAP.get(tag.strip().lower())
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

    def __post_init__(self) -> None:
        object.__setattr__(self, "file_path", self.file_path.strip())
        object.__setattr__(self, "captured_at", ensure_utc(self.captured_at))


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
    title: str | None = None
    content: str = ""
    starred: bool = False
    media: tuple[JournalMedia, ...] = ()
    ai_metadata: AiJournalMetadata | None = None
    trichome_reading: TrichomeReading | None = None
    canopy_temp_c: float | None = None
    canopy_rh_pct: float | None = None
    leaf_vpd_kpa: float | None = None
    burped_container_ids: tuple[str, ...] = ()
    cuttings_count: int | None = None

    def __post_init__(self) -> None:
        object.__setattr__(self, "timestamp_utc", ensure_utc(self.timestamp_utc))
        object.__setattr__(self, "tags", normalize_journal_tags(self.tags))
        object.__setattr__(self, "title", normalize_journal_title(self.title))
        object.__setattr__(self, "content", normalize_journal_content(self.content))
        object.__setattr__(self, "cuttings_count", normalize_cuttings_count(self.cuttings_count))
        deduped_media: list[JournalMedia] = []
        seen_paths: set[str] = set()
        for item in self.media:
            if not item.file_path or item.file_path in seen_paths:
                continue
            seen_paths.add(item.file_path)
            deduped_media.append(item)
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

        As soon as a grower adds title/content/trichomes, stars, re-tags (including clearing tags),
        or attaches extra photos, the entry graduates into the protected user-entry bucket.
        """
        if (
            self.title is not None
            or self.content.strip()
            or self.starred
            or self.trichome_reading is not None
            or self.ai_metadata is not None
            or self.burped_container_ids
            or self.cuttings_count is not None
            or len(self.media) != 1
            or self.tags != (JOURNAL_TAG_SNAPSHOT,)
        ):
            return False
        m = self.media[0]
        slot_key = m.slot_key.strip() if m.slot_key is not None else ""
        return m.source == "camera" and bool(slot_key) and slot_key not in _NON_SCHEDULED_SLOT_KEYS


def sum_journal_cuttings(entries: Sequence[RunJournalEntry]) -> int:
    """Return total cuttings taken across all journal entries in a run."""
    return sum(entry.cuttings_count for entry in entries if entry.cuttings_count is not None)


def sort_dedup_journal(entries: Sequence[RunJournalEntry]) -> list[RunJournalEntry]:
    """Deduplicate journal entries by ``entry_id`` (last write wins) and sort chronologically."""
    deduped = {entry.entry_id: entry for entry in entries}
    return sorted(
        deduped.values(),
        key=lambda item: (ensure_utc(item.timestamp_utc), item.entry_id),
    )


def is_migrated_legacy_snapshot(entry: RunJournalEntry) -> bool:
    """Return True for standalone media entries created by the v1.1 -> v1.2 snapshot migration."""
    return (
        bool(entry.media) and _MIGRATED_LEGACY_SNAPSHOT_ID_RE.fullmatch(entry.entry_id) is not None
    )


def _resolve_retention_bucket(
    entry: RunJournalEntry,
    *,
    resolved_primary: str | None,
    max_user_entries: int,
    max_auto_per_camera: int,
    effective_max_phase: int,
    effective_max_legacy_snap: int,
) -> tuple[tuple[str, str], int]:
    """Return ``(bucket_key, limit)`` for one journal entry under partitioned retention."""
    if entry.is_bare_scheduled_snapshot():
        return ("auto", entry.media[0].camera_id or resolved_primary or ""), max_auto_per_camera
    if JOURNAL_TAG_PHASE_CHANGE in entry.tags:
        return ("phase", ""), effective_max_phase
    if is_migrated_legacy_snapshot(entry):
        lead = entry.media[0]
        if lead.source == "upload":
            return ("legacy_upload", ""), effective_max_legacy_snap
        return (
            "legacy_camera",
            lead.camera_id or resolved_primary or "",
        ), effective_max_legacy_snap
    return ("user", ""), max_user_entries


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
    if not ordered:
        return [], []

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

    bucket_counts: dict[tuple[str, str], int] = {}
    kept_reversed: list[RunJournalEntry] = []
    evicted_reversed: list[RunJournalEntry] = []

    for entry in reversed(ordered):
        bucket_key, limit = _resolve_retention_bucket(
            entry,
            resolved_primary=resolved_primary,
            max_user_entries=max_user_entries,
            max_auto_per_camera=max_auto_per_camera,
            effective_max_phase=effective_max_phase,
            effective_max_legacy_snap=effective_max_legacy_snap,
        )
        cur = bucket_counts.get(bucket_key, 0)
        if cur < limit:
            bucket_counts[bucket_key] = cur + 1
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

    def __post_init__(self) -> None:
        object.__setattr__(self, "started_at", ensure_utc(self.started_at))
        if self.ended_at is not None:
            object.__setattr__(self, "ended_at", ensure_utc(self.ended_at))


@dataclass(frozen=True, slots=True)
class RunMetadata:
    """Optional cultivar, genetics, substrate, harvest-target, lineage, and yield metadata."""

    run_name: str | None = None
    cultivar: str | None = None
    breeder: str | None = None
    genetics_type: str | None = None
    plant_count: int | None = None
    substrate_note: str | None = None
    dry_yield_grams: float | None = None
    expected_harvest_day: int | None = None
    harvest_slot_preference: str = HARVEST_SLOT_ANY_TIME
    run_type: str = RunType.STANDARD.value
    source_mother_entry_id: str | None = None
    source_mother_run_id: str | None = None
    source_mother_label: str | None = None


def compute_yield_grams_per_kwh(
    dry_yield_grams: float | None,
    total_energy_kwh: float | None,
) -> float | None:
    """Return yield efficiency in ``g/kWh`` when both dry yield and energy are positive."""
    if (
        not is_finite_number(dry_yield_grams)
        or not is_finite_number(total_energy_kwh)
        or dry_yield_grams <= 0.0
        or total_energy_kwh <= 0.0
    ):
        return None
    ratio = dry_yield_grams / total_energy_kwh
    return round(ratio, 3) if math.isfinite(ratio) else None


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

    def __post_init__(self) -> None:
        object.__setattr__(self, "finished_at", ensure_utc(self.finished_at))
        if self.started_at is not None:
            object.__setattr__(self, "started_at", ensure_utc(self.started_at))
        if self.drying_finished_at is not None:
            object.__setattr__(self, "drying_finished_at", ensure_utc(self.drying_finished_at))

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
    current_run_phase_actual_days: dict[str, int] = field(default_factory=dict)
    harvest_ready_marked: bool = False
    harvest_slot_fired_at: datetime | None = None
    harvest_slot_active_window_end: datetime | None = None
    current_run_journal: list[RunJournalEntry] = field(default_factory=list)
    run_history: list[LastRunSummary] = field(default_factory=list)
    fire_shutdown: FireShutdownLatch | None = None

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
        target_id = summary.run_id.strip().lower()
        for idx in range(len(self.run_history) - 1, -1, -1):
            if self.run_history[idx].run_id.strip().lower() == target_id:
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
    prev = state.counters
    if prev.run_started_at is None or prev.phase_started_at is None:
        clamped_day = 1 if isinstance(phase_day, bool) else max(1, min(365, phase_day))
        inferred_start = ensure_utc(now_utc) - timedelta(days=clamped_day - 1)
        phase_started_at = (
            ensure_utc(prev.phase_started_at)
            if prev.phase_started_at is not None
            else inferred_start
        )
        run_started_at = (
            min(ensure_utc(prev.run_started_at), phase_started_at)
            if prev.run_started_at is not None
            else min(inferred_start, phase_started_at)
        )
        state.counters = replace(
            prev,
            run_started_at=run_started_at,
            phase_started_at=phase_started_at,
        )
        changed = True
    else:
        phase_started_at = ensure_utc(prev.phase_started_at)

    if state.active_phase in _FLOWER_PHASES and state.flower_started_at is None:
        state.flower_started_at = phase_started_at
        changed = True
    if not state.current_run_phase_history:
        state.current_run_phase_history = [
            PhaseRecord(
                phase=state.active_phase.value,
                started_at=phase_started_at,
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
        self._closed: bool = False

    def set_on_save(self, callback: Callable[[], None] | None) -> None:
        """Register an optional hook invoked whenever ``async_save`` persists state."""
        self._on_save = callback

    @property
    def key(self) -> str:
        """Return the underlying storage key."""
        return self._store.key

    @property
    def is_closed(self) -> bool:
        """Return True once the store has been closed and made read-only."""
        return self._closed

    def close(self) -> None:
        """Mark the store closed and read-only so queued or future saves never write to disk."""
        # Public Store.make_read_only() causes HA's Store write path to drop any already-scheduled
        # delay timer or final-write flush cleanly without mutating private Store internals.
        self._closed = True
        self._store.make_read_only()

    async def async_load(
        self,
        *,
        default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
        default_mode: OperatingMode = OperatingMode.AUTOPILOT,
        persist_migration: bool = True,
    ) -> StoredGrowboxState:
        """Load persisted growbox runtime state, auto-upgrading legacy journal/snapshot stores."""
        from .codec import needs_v1_2_journal_migration, needs_v1_5_journal_migration

        raw = await self._store.async_load()
        state = StoredGrowboxState.from_dict(
            raw,
            default_phase=default_phase,
            default_mode=default_mode,
        )
        # Persist once after migrating legacy v1.1 snapshots/phases or v1.4 text/body entries.
        if (
            persist_migration
            and isinstance(raw, dict)
            and (needs_v1_2_journal_migration(raw) or needs_v1_5_journal_migration(raw))
        ):
            try:
                await self.async_save(state)
            except (OSError, HomeAssistantError) as err:
                _LOGGER.warning(
                    "Failed to persist migrated store for %s; continuing with in-memory state: %s",
                    self._store.key,
                    err,
                )
        return state

    async def async_save(self, state: StoredGrowboxState) -> None:
        """Persist growbox runtime state atomically unless the store has been closed."""
        if self._closed:
            return
        await self._store.async_save(state.to_dict())
        if self._on_save is not None:
            self._on_save()

    def async_delay_save(
        self,
        state: StoredGrowboxState,
        *,
        delay: float = DEFAULT_STORAGE_SAVE_DELAY_SECONDS,
    ) -> None:
        """Schedule a debounced atomic save for routine coordinator ticks unless closed."""
        if self._closed:
            return
        safe_delay = (
            max(0.0, float(delay))
            if is_finite_number(delay)
            else DEFAULT_STORAGE_SAVE_DELAY_SECONDS
        )
        # Pass bound to_dict callable so HA serializes latest state at flush time, not now.
        self._store.async_delay_save(state.to_dict, delay=safe_delay)

    async def async_remove(self) -> None:
        """Delete the persisted storage file when the config entry is removed."""
        await self._store.async_remove()
