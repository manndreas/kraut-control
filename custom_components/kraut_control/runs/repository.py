"""Single resolver for active / post-harvest / archived runs (TD-06).

``StoredGrowboxState.run_history`` is the only persisted list; ``last_run_summary`` is a
read-only alias of its tail. Callers resolve runs through this repository instead of
re-implementing ``last_run_summary or run_history[-1]`` fallbacks.
"""

from __future__ import annotations

from ..persistence import LastRunSummary, StoredGrowboxState


class RunRepository:
    """Read-side view over the runs held by one ``StoredGrowboxState``."""

    __slots__ = ("_state",)

    def __init__(self, state: StoredGrowboxState) -> None:
        self._state = state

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

    def find_archived(self, run_id: str) -> LastRunSummary | None:
        """Look up an archived run by ID (case-insensitive)."""
        key = run_id.strip().lower()
        for run in self._state.run_history:
            if run.run_id.lower() == key:
                return run
        return None

    @property
    def current_already_archived(self) -> bool:
        """True during Drying/Curing, when the active run id is already archived."""
        latest = self._state.last_run_summary
        return latest is not None and latest.run_id == self._state.current_run_id


def runs_of(state: StoredGrowboxState) -> RunRepository:
    """Return the :class:`RunRepository` for ``state``."""
    return RunRepository(state)
