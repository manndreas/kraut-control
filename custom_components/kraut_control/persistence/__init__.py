"""Versioned persistence models, codec, and config-entry migrations for KrautControl."""

from __future__ import annotations

from .migration import async_migrate_entry
from .store import (
    MAX_PHASE_CHANGE_ENTRIES_PER_RUN,
    AiJournalMetadata,
    JournalMedia,
    KrautControlStore,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    TrichomeReading,
    bound_run_journal,
    compute_yield_grams_per_kwh,
    normalize_cuttings_count,
    normalize_journal_content,
    normalize_journal_tags,
    normalize_journal_title,
    partition_bounded_journal,
    seed_initial_run_state,
    sort_dedup_journal,
    sum_journal_cuttings,
)

__all__ = [
    "MAX_PHASE_CHANGE_ENTRIES_PER_RUN",
    "AiJournalMetadata",
    "JournalMedia",
    "KrautControlStore",
    "LastRunSummary",
    "PhaseRecord",
    "RunJournalEntry",
    "RunMetadata",
    "StoredGrowboxState",
    "TrichomeReading",
    "async_migrate_entry",
    "bound_run_journal",
    "compute_yield_grams_per_kwh",
    "normalize_cuttings_count",
    "normalize_journal_content",
    "normalize_journal_tags",
    "normalize_journal_title",
    "partition_bounded_journal",
    "seed_initial_run_state",
    "sort_dedup_journal",
    "sum_journal_cuttings",
]
