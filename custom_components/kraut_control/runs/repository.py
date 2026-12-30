"""Single resolver for active / post-harvest / archived runs.

``StoredGrowboxState.run_history`` is the only persisted list; ``last_run_summary`` is a
read-only alias of its tail. Callers resolve runs and selectors (``"current"`` vs archived
run IDs, including post-harvest Drying/Curing where active and archived share a ``run_id``)
through this repository instead of duplicating fallback chains.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from ..coercion import opt_str
from ..persistence import LastRunSummary, RunJournalEntry, StoredGrowboxState, sort_dedup_journal

__all__ = [
    "ACTIVE_RUN_SELECTOR",
    "ResolvedRunTarget",
    "RunRepository",
    "merged_active_run_journal",
    "normalize_run_selector",
    "runs_of",
]

ACTIVE_RUN_SELECTOR: Final = "current"


def normalize_run_selector(run_id: str | None) -> str | None:
    """Normalize an optional user/UI run selector to stripped lowercase, or ``None``."""
    cleaned = opt_str(run_id)
    return cleaned.lower() if cleaned is not None else None


@dataclass(frozen=True, slots=True)
class ResolvedRunTarget:
    """Single resolved target of a run selector (either active or a specific archived run)."""

    is_active: bool
    archived: LastRunSummary | None = None


class RunRepository:
    """Read-side view over the runs held by one ``StoredGrowboxState``."""

    __slots__ = ("_state",)

    def __init__(self, state: StoredGrowboxState) -> None:
        self._state = state

    def _current_run_key(self) -> str | None:
        return normalize_run_selector(self._state.current_run_id)

    def _find_archived_by_key(self, key: str) -> LastRunSummary | None:
        for run in reversed(self._state.run_history):
            if normalize_run_selector(run.run_id) == key:
                return run
        return None

    @property
    def archived(self) -> list[LastRunSummary]:
        """Archived runs, oldest first (copy)."""
        return list(self._state.run_history)

    @property
    def archived_count(self) -> int:
        """Number of archived runs."""
        return len(self._state.run_history)

    @property
    def latest_archived(self) -> LastRunSummary | None:
        """Most recently archived run, if any."""
        return self._state.last_run_summary

    def require_latest_archived(self) -> LastRunSummary:
        """Return the most recent archived run or raise ``LookupError``."""
        latest = self._state.last_run_summary
        if latest is None:
            raise LookupError("no archived run")
        return latest

    def find_archived(self, run_id: str | None) -> LastRunSummary | None:
        """Look up the most recent archived run by ID (case-insensitive)."""
        key = normalize_run_selector(run_id)
        if key is None:
            return None
        return self._find_archived_by_key(key)

    @property
    def current_already_archived(self) -> bool:
        """True when the latest archived run matches the active ``current_run_id``."""
        # Inspect only the tail (last_run_summary): post-harvest lifecycle callers pair this
        # guard with require_latest_archived() / update_latest_archived_run().
        cur_key = self._current_run_key()
        latest = self._state.last_run_summary
        return (
            cur_key is not None
            and latest is not None
            and normalize_run_selector(latest.run_id) == cur_key
        )

    def resolve_selector(
        self,
        run_id: str | None,
        *,
        prefer_archived_on_id: bool = True,
    ) -> ResolvedRunTarget | None:
        """Resolve a selector token to the active run or a matching archived run.

        ``None``, blank strings, and ``"current"`` always select the active run. When
        ``prefer_archived_on_id`` is True (UI dropdown / exports), a plain ``run_id`` matches
        an archived run before falling back to ``current_run_id`` so post-harvest archives
        stay addressable.
        """
        req = normalize_run_selector(run_id)
        if req is None or req == ACTIVE_RUN_SELECTOR:
            return ResolvedRunTarget(is_active=True)
        is_current = req == self._current_run_key()
        if is_current and not prefer_archived_on_id:
            return ResolvedRunTarget(is_active=True)
        if (arch := self._find_archived_by_key(req)) is not None:
            return ResolvedRunTarget(is_active=False, archived=arch)
        if is_current:
            return ResolvedRunTarget(is_active=True)
        return None

    def resolve_search_order(
        self,
        run_id: str | None,
    ) -> tuple[bool, tuple[LastRunSummary, ...]]:
        """Return ``(search_active, archived_candidates)`` for locating an item by selector.

        - ``None`` or blank: search active run first, then all archived runs (newest first).
        - ``"current"``: search active run only.
        - Active ``current_run_id``: search active run, falling through to its post-harvest
          archive if one exists.
        - Any other ID: search that archived run only (raises ``KeyError`` if unknown).
        """
        raw = opt_str(run_id)
        if raw is None:
            return True, tuple(reversed(self._state.run_history))
        req = raw.lower()
        if req == ACTIVE_RUN_SELECTOR:
            return True, ()
        arch = self._find_archived_by_key(req)
        if req == self._current_run_key():
            return True, ((arch,) if arch is not None else ())
        if arch is None:
            raise KeyError(raw)
        return False, (arch,)


def runs_of(state: StoredGrowboxState) -> RunRepository:
    """Return the :class:`RunRepository` for ``state``."""
    return RunRepository(state)


def merged_active_run_journal(
    state: StoredGrowboxState,
    *,
    active_journal: Sequence[RunJournalEntry] | None = None,
) -> list[RunJournalEntry]:
    """Return active journal entries merged with the post-harvest archive when sharing ``run_id``.

    During post-harvest Drying/Curing, ``state.current_run_id`` matches
    ``state.run_history[-1].run_id`` (``runs_of(state).current_already_archived`` is True),
    so both share one run identity and timelapse path. Merging archived entries ahead of
    active entries preserves cultivation frames while letting post-harvest edits win on
    ``entry_id`` collisions.
    """
    current = state.current_run_journal if active_journal is None else active_journal
    repo = runs_of(state)
    if repo.current_already_archived:
        latest = repo.require_latest_archived()
        return sort_dedup_journal([*latest.journal, *current])
    return list(current)
