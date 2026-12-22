"""Single resolver for active / post-harvest / archived runs (TD-06).

``StoredGrowboxState.run_history`` is the only persisted list; ``last_run_summary`` is a
read-only alias of its tail. Callers resolve runs and selectors (``"current"`` vs archived
run IDs, including post-harvest Drying/Curing where active and archived share a ``run_id``)
through this repository instead of duplicating fallback chains.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from ..persistence import LastRunSummary, StoredGrowboxState

ACTIVE_RUN_SELECTOR: Final = "current"


def normalize_run_selector(run_id: str | None) -> str | None:
    """Normalize an optional user/UI run selector to stripped lowercase, or ``None``."""
    if isinstance(run_id, str) and run_id.strip():
        return run_id.strip().lower()
    return None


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
        """Look up the most recent archived run by ID (case-insensitive)."""
        key = run_id.strip().lower()
        for run in reversed(self._state.run_history):
            if run.run_id.strip().lower() == key:
                return run
        return None

    @property
    def current_already_archived(self) -> bool:
        """True during Drying/Curing, when the active run id is already archived."""
        latest = self._state.last_run_summary
        return (
            latest is not None
            and latest.run_id.strip().lower() == self._state.current_run_id.strip().lower()
        )

    def resolve_selector(
        self,
        run_id: str | None,
        *,
        prefer_archived_on_id: bool = True,
    ) -> ResolvedRunTarget | None:
        """Resolve a selector token to the active run or a matching archived run.

        ``None`` and ``"current"`` always select the active run. When ``prefer_archived_on_id``
        is True (UI dropdown / exports), a plain ``run_id`` matches an archived run before
        falling back to ``current_run_id`` so post-harvest archives stay addressable.
        """
        req = normalize_run_selector(run_id)
        if req is None or req == ACTIVE_RUN_SELECTOR:
            return ResolvedRunTarget(is_active=True)
        cur_lower = self._state.current_run_id.strip().lower()
        if prefer_archived_on_id:
            if (arch := self.find_archived(req)) is not None:
                return ResolvedRunTarget(is_active=False, archived=arch)
            if req == cur_lower:
                return ResolvedRunTarget(is_active=True)
            return None
        if req == cur_lower:
            return ResolvedRunTarget(is_active=True)
        if (arch := self.find_archived(req)) is not None:
            return ResolvedRunTarget(is_active=False, archived=arch)
        return None

    def resolve_search_order(
        self,
        run_id: str | None,
    ) -> tuple[bool, tuple[LastRunSummary, ...]]:
        """Return ``(search_active, archived_candidates)`` for locating an item by selector.

        - ``None``: search active run first, then all archived runs (newest first).
        - ``"current"``: search active run only.
        - Active ``current_run_id``: search active run, falling through to its post-harvest
          archive if one exists.
        - Any other ID: search that archived run only (raises ``KeyError`` if unknown).
        """
        req = normalize_run_selector(run_id)
        if req is None:
            return True, tuple(reversed(self._state.run_history))
        if req == ACTIVE_RUN_SELECTOR:
            return True, ()
        if req == self._state.current_run_id.strip().lower():
            arch = self.find_archived(req)
            return True, ((arch,) if arch is not None else ())
        arch = self.find_archived(req)
        if arch is None:
            raise KeyError(run_id or "")
        return False, (arch,)


def runs_of(state: StoredGrowboxState) -> RunRepository:
    """Return the :class:`RunRepository` for ``state``."""
    return RunRepository(state)
