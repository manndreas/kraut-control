"""Unit tests for the run selector and archive resolver in ``runs/repository.py``."""

from __future__ import annotations

from dataclasses import FrozenInstanceError
from datetime import UTC, datetime
from typing import Any

import pytest

from custom_components.kraut_control.persistence import LastRunSummary, StoredGrowboxState
from custom_components.kraut_control.runs import repository as repo_mod
from custom_components.kraut_control.runs.repository import (
    ACTIVE_RUN_SELECTOR,
    ResolvedRunTarget,
    RunRepository,
    normalize_run_selector,
    runs_of,
)

_TS = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)


class _CustomRunIdState(StoredGrowboxState):
    """Test state allowing arbitrary ``current_run_id`` values (including blank/whitespace)."""

    __slots__ = ("_override_current_run_id",)

    def __init__(
        self,
        *,
        current_run_id: str,
        run_history: list[LastRunSummary] | None = None,
    ) -> None:
        super().__init__(run_counter=1, run_history=list(run_history or ()))
        self._override_current_run_id = current_run_id

    @property
    def current_run_id(self) -> str:
        return self._override_current_run_id


def _summary(run_id: str, run_number: int = 1, *, total_days: int = 60) -> LastRunSummary:
    return LastRunSummary(
        run_id=run_id,
        run_number=run_number,
        started_at=_TS,
        finished_at=_TS,
        total_days=total_days,
        flower_days=40,
        total_energy_kwh=100.0,
        average_stability_score=91.5,
    )


def test_public_exports_and_target_value_semantics() -> None:
    """Verify module exports, selector constant, and immutable ResolvedRunTarget."""
    assert set(repo_mod.__all__) == {
        "ACTIVE_RUN_SELECTOR",
        "ResolvedRunTarget",
        "RunRepository",
        "merged_active_run_journal",
        "normalize_run_selector",
        "runs_of",
    }
    assert ACTIVE_RUN_SELECTOR == "current"

    active_target = ResolvedRunTarget(is_active=True)
    assert active_target.is_active is True
    assert active_target.archived is None
    with pytest.raises(FrozenInstanceError):
        active_target.is_active = False  # type: ignore[misc]

    arch = _summary("run-001", 1)
    arch_target = ResolvedRunTarget(is_active=False, archived=arch)
    assert arch_target == ResolvedRunTarget(is_active=False, archived=arch)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, None),
        ("", None),
        ("   ", None),
        ("\t\n ", None),
        ("current", "current"),
        ("  CURRENT\t\n", "current"),
        ("Run-001", "run-001"),
        ("  RuN-042  ", "run-042"),
    ],
)
def test_normalize_run_selector_strings(raw: str | None, expected: str | None) -> None:
    """Normalize valid run selectors to stripped lowercase and blank/None to None."""
    assert normalize_run_selector(raw) == expected


def test_normalize_run_selector_rejects_non_string_runtime_values() -> None:
    """Return None defensively when untyped callers pass non-string values."""
    invalid_values: tuple[object, ...] = (123, True, False, [], {}, b"run-001")
    for bad in invalid_values:
        untyped: Any = bad
        assert normalize_run_selector(untyped) is None


def test_empty_run_history_behavior() -> None:
    """Handle empty archive history consistently across all repository methods."""
    state = StoredGrowboxState(run_counter=3)
    repo = runs_of(state)

    assert isinstance(repo, RunRepository)
    assert repo.archived == []
    assert repo.archived_count == 0
    assert repo.latest_archived is None
    assert repo.current_already_archived is False

    with pytest.raises(LookupError, match="no archived run"):
        repo.require_latest_archived()

    for query in (None, "", "   ", ACTIVE_RUN_SELECTOR, "run-003", "run-999"):
        assert repo.find_archived(query) is None

    for prefer_archived in (True, False):
        for active_sel in (None, "", "   ", "current", "  CURRENT  ", "run-003", "  RUN-003 "):
            assert repo.resolve_selector(
                active_sel, prefer_archived_on_id=prefer_archived
            ) == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector("run-002", prefer_archived_on_id=prefer_archived) is None

    for active_only in (None, "", "   ", "current", "  CURRENT  ", "run-003", "  RUN-003  "):
        assert repo.resolve_search_order(active_only) == (True, ())

    with pytest.raises(KeyError) as exc_info:
        repo.resolve_search_order("  Run-999  ")
    assert exc_info.value.args == ("Run-999",)


def test_archived_copy_isolation_and_live_view() -> None:
    """archived returns a defensive copy while the repository tracks live state mutations."""
    arch1 = _summary("run-001", 1)
    arch2 = _summary("run-002", 2)
    state = StoredGrowboxState(run_counter=2, run_history=[arch1])
    repo = runs_of(state)

    copied = repo.archived
    assert copied == [arch1]
    copied.clear()
    assert state.run_history == [arch1]
    assert repo.archived_count == 1
    assert repo.latest_archived is arch1
    assert repo.require_latest_archived() is arch1

    # Appending to state is immediately visible through the existing RunRepository view.
    state.append_archived_run(arch2)
    assert repo.archived == [arch1, arch2]
    assert repo.archived_count == 2
    assert repo.latest_archived is arch2
    assert repo.require_latest_archived() is arch2
    assert repo.current_already_archived is True


def test_normal_active_run_with_prior_archives() -> None:
    """Resolve active vs older archived runs consistently when current_run_id is unarchived."""
    arch1 = _summary("run-001", 1)
    arch2 = _summary("  Run-002  ", 2)
    state = StoredGrowboxState(run_counter=3, run_history=[arch1, arch2])
    repo = runs_of(state)

    assert repo.current_already_archived is False
    assert repo.find_archived("RUN-001") is arch1
    assert repo.find_archived("  run-002 ") is arch2
    assert repo.find_archived("run-003") is None
    assert repo.find_archived("missing") is None

    for prefer_archived in (True, False):
        assert repo.resolve_selector(
            None, prefer_archived_on_id=prefer_archived
        ) == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector(
            "   ", prefer_archived_on_id=prefer_archived
        ) == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector(
            " CURRENT ", prefer_archived_on_id=prefer_archived
        ) == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector(
            "  RUN-003 ", prefer_archived_on_id=prefer_archived
        ) == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector(
            "run-002", prefer_archived_on_id=prefer_archived
        ) == ResolvedRunTarget(is_active=False, archived=arch2)
        assert repo.resolve_selector(
            "RUN-001", prefer_archived_on_id=prefer_archived
        ) == ResolvedRunTarget(is_active=False, archived=arch1)
        assert repo.resolve_selector("missing", prefer_archived_on_id=prefer_archived) is None

    assert repo.resolve_search_order(None) == (True, (arch2, arch1))
    assert repo.resolve_search_order("   ") == (True, (arch2, arch1))
    assert repo.resolve_search_order("current") == (True, ())
    assert repo.resolve_search_order("  CURRENT  ") == (True, ())
    assert repo.resolve_search_order("run-003") == (True, ())
    assert repo.resolve_search_order("  RUN-002  ") == (False, (arch2,))
    assert repo.resolve_search_order("run-001") == (False, (arch1,))
    with pytest.raises(KeyError) as exc_info:
        repo.resolve_search_order("missing")
    assert exc_info.value.args == ("missing",)


def test_post_harvest_tail_archived_current_run() -> None:
    """During Drying/Curing, active current_run_id matches the latest archived tail run."""
    arch1 = _summary("run-001", 1)
    arch2 = _summary("  Run-002 ", 2)
    state = StoredGrowboxState(run_counter=2, run_history=[arch1, arch2])
    repo = runs_of(state)

    assert repo.current_already_archived is True
    assert repo.latest_archived is arch2
    assert repo.require_latest_archived() is arch2

    # None / blank / "current" always select active regardless of prefer_archived_on_id.
    for prefer_archived in (True, False):
        for sel in (None, "", "  ", "current", "CURRENT"):
            assert repo.resolve_selector(
                sel, prefer_archived_on_id=prefer_archived
            ) == ResolvedRunTarget(is_active=True)

    # Explicit current_run_id prefers archive when prefer_archived_on_id=True, active when False.
    assert repo.resolve_selector("run-002", prefer_archived_on_id=True) == ResolvedRunTarget(
        is_active=False, archived=arch2
    )
    assert repo.resolve_selector("  RUN-002  ", prefer_archived_on_id=False) == ResolvedRunTarget(
        is_active=True
    )
    assert repo.resolve_selector("run-001", prefer_archived_on_id=True) == ResolvedRunTarget(
        is_active=False, archived=arch1
    )
    assert repo.resolve_selector("run-001", prefer_archived_on_id=False) == ResolvedRunTarget(
        is_active=False, archived=arch1
    )

    # Search order: "current" searches active only; explicit current_run_id falls through to arch2.
    assert repo.resolve_search_order("current") == (True, ())
    assert repo.resolve_search_order("  RUN-002 ") == (True, (arch2,))
    assert repo.resolve_search_order("run-001") == (False, (arch1,))
    assert repo.resolve_search_order(None) == (True, (arch2, arch1))


def test_post_harvest_non_tail_archived_current_run() -> None:
    """Non-tail archive matching current_run_id stays addressable without tripping tail guard."""
    arch1 = _summary("run-001", 1)
    arch2 = _summary("run-002", 2)
    # Active current_run_id ("run-001") exists in run_history, but arch2 ("run-002") is the tail.
    state = StoredGrowboxState(run_counter=1, run_history=[arch1, arch2])
    repo = runs_of(state)

    # Tail guard must stay False so lifecycle callers using require_latest_archived() never touch arch2.
    assert repo.current_already_archived is False
    assert repo.latest_archived is arch2
    assert repo.find_archived("run-001") is arch1

    # Explicit ID resolution and search order still locate arch1 consistently.
    assert repo.resolve_selector("run-001", prefer_archived_on_id=True) == ResolvedRunTarget(
        is_active=False, archived=arch1
    )
    assert repo.resolve_selector("run-001", prefer_archived_on_id=False) == ResolvedRunTarget(
        is_active=True
    )
    assert repo.resolve_selector("current", prefer_archived_on_id=True) == ResolvedRunTarget(
        is_active=True
    )
    assert repo.resolve_search_order("run-001") == (True, (arch1,))
    assert repo.resolve_search_order("run-002") == (False, (arch2,))
    assert repo.resolve_search_order(None) == (True, (arch2, arch1))


def test_duplicate_run_ids_in_history_prefer_most_recent() -> None:
    """When run_history contains duplicate run_ids, lookups consistently select the newest."""
    arch1_old = _summary("run-001", 1, total_days=50)
    arch2 = _summary("run-002", 2, total_days=60)
    arch1_new = _summary("RUN-001", 1, total_days=75)

    state_other_active = StoredGrowboxState(
        run_counter=3,
        run_history=[arch1_old, arch2, arch1_new],
    )
    repo = runs_of(state_other_active)

    assert repo.archived == [arch1_old, arch2, arch1_new]
    assert repo.archived_count == 3
    assert repo.latest_archived is arch1_new
    assert repo.current_already_archived is False
    assert repo.find_archived("run-001") is arch1_new
    assert repo.resolve_selector("run-001", prefer_archived_on_id=True) == ResolvedRunTarget(
        is_active=False, archived=arch1_new
    )
    assert repo.resolve_selector("run-001", prefer_archived_on_id=False) == ResolvedRunTarget(
        is_active=False, archived=arch1_new
    )
    assert repo.resolve_search_order("run-001") == (False, (arch1_new,))
    assert repo.resolve_search_order(None) == (True, (arch1_new, arch2, arch1_old))

    # When current_run_id also matches the duplicated tail entry, search falls through to newest.
    state_dup_active = StoredGrowboxState(
        run_counter=1,
        run_history=[arch1_old, arch2, arch1_new],
    )
    repo_active = runs_of(state_dup_active)
    assert repo_active.current_already_archived is True
    assert repo_active.resolve_search_order("run-001") == (True, (arch1_new,))


def test_blank_current_run_id_and_blank_archived_ids_never_match() -> None:
    """Blank or whitespace IDs never falsely match each other or empty queries."""
    arch_empty = _summary("", 1)
    arch_spaces = _summary("   ", 2)
    arch_valid = _summary("run-003", 3)

    for blank_current in ("", "   ", "\t\n"):
        state = _CustomRunIdState(
            current_run_id=blank_current,
            run_history=[arch_empty, arch_spaces],
        )
        repo = runs_of(state)

        assert repo.current_already_archived is False
        assert repo.find_archived(None) is None
        assert repo.find_archived("") is None
        assert repo.find_archived("   ") is None
        assert repo.resolve_selector(None) == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector("") == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector("   ") == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector("current") == ResolvedRunTarget(is_active=True)
        assert repo.resolve_selector("run-001", prefer_archived_on_id=True) is None
        assert repo.resolve_selector("run-001", prefer_archived_on_id=False) is None
        assert repo.resolve_search_order(None) == (True, (arch_spaces, arch_empty))
        assert repo.resolve_search_order("   ") == (True, (arch_spaces, arch_empty))
        assert repo.resolve_search_order("current") == (True, ())
        with pytest.raises(KeyError) as exc_info:
            repo.resolve_search_order("run-001")
        assert exc_info.value.args == ("run-001",)

    # Valid current_run_id against a blank-ID tail entry must also report False.
    state_mixed = StoredGrowboxState(run_counter=3, run_history=[arch_valid, arch_spaces])
    repo_mixed = runs_of(state_mixed)
    assert repo_mixed.current_already_archived is False
    assert repo_mixed.find_archived("run-003") is arch_valid
    assert repo_mixed.find_archived("") is None
    assert repo_mixed.find_archived("   ") is None


def test_active_selector_literal_takes_precedence_over_archived_run_named_current() -> None:
    """The reserved 'current' selector always targets the active run, even if archived."""
    arch_current = _summary("current", 1)
    state = StoredGrowboxState(run_counter=2, run_history=[arch_current])
    repo = runs_of(state)

    assert repo.find_archived("current") is arch_current
    assert repo.resolve_selector("current", prefer_archived_on_id=True) == ResolvedRunTarget(
        is_active=True
    )
    assert repo.resolve_selector(" CURRENT ", prefer_archived_on_id=False) == ResolvedRunTarget(
        is_active=True
    )
    assert repo.resolve_search_order("current") == (True, ())
    assert repo.resolve_search_order(None) == (True, (arch_current,))
