"""Unit tests for the ``coordinator.read_models`` package facade and ``ReadModelCache``."""

from __future__ import annotations

import ast
from dataclasses import fields
from datetime import UTC, datetime
from pathlib import Path
from types import MappingProxyType
from typing import get_args

import pytest

from custom_components.kraut_control.coordinator import read_models as read_models_pkg
from custom_components.kraut_control.coordinator.read_models import (
    ClassifiedStabilityLevel,
    ReadModelCache,
    RunEnergyProjection,
    StabilityLevel,
    _classify_akf_status,
)
from custom_components.kraut_control.coordinator.read_models import alerts as alerts_mod
from custom_components.kraut_control.coordinator.read_models import energy as energy_mod
from custom_components.kraut_control.coordinator.read_models import harvest as harvest_mod
from custom_components.kraut_control.engine import PersistentCounters
from custom_components.kraut_control.engine.harvest import (
    DryingReadinessAssessment,
    HarvestReadinessEvaluation,
    HarvestSlotWindow,
    TrichomeTrend,
)
from custom_components.kraut_control.persistence import PhaseRecord

READ_MODELS_DIR = Path(read_models_pkg.__file__).resolve().parent


def _isort_all_sort_key(name: str) -> tuple[int, str, str]:
    """Match ruff RUF022 ordering: constants, CamelCase types, then snake_case callables."""
    if name.isupper():
        group = 0
    elif name[0].isupper():
        group = 1
    else:
        group = 2
    return (group, name.lower(), name)


def test_facade_all_is_strictly_public_sorted_and_matches_submodules() -> None:
    """Facade ``__all__`` exports every public submodule symbol in sorted order with zero drift."""
    exported = read_models_pkg.__all__
    assert exported
    assert len(exported) == len(set(exported)), "Duplicate names in read_models.__all__"
    assert all(not name.startswith("_") for name in exported), (
        "Private symbols must not be listed in read_models.__all__"
    )
    assert exported == sorted(exported, key=_isort_all_sort_key), (
        "read_models.__all__ must stay in RUF022 natural sort order"
    )

    submodule_public: dict[str, object] = {}
    for submod in (alerts_mod, energy_mod, harvest_mod):
        for name in submod.__all__:
            if name.startswith("_"):
                continue
            assert name not in submodule_public, (
                f"Duplicate public export across submodules: {name}"
            )
            submodule_public[name] = getattr(submod, name)

    expected_all = set(submodule_public) | {"ReadModelCache"}
    assert set(exported) == expected_all

    for name, expected_obj in submodule_public.items():
        assert getattr(read_models_pkg, name) is expected_obj
    assert read_models_pkg.ReadModelCache is ReadModelCache


def test_stability_type_aliases_and_legacy_private_reexport() -> None:
    """Stability Literal aliases are public; ``_classify_akf_status`` stays outside ``__all__``."""
    assert ClassifiedStabilityLevel is alerts_mod.ClassifiedStabilityLevel
    assert StabilityLevel is alerts_mod.StabilityLevel
    assert get_args(ClassifiedStabilityLevel.__value__) == ("good", "warn", "poor")
    assert get_args(StabilityLevel.__value__) == ("good", "warn", "poor", "unknown")

    assert "_classify_akf_status" not in read_models_pkg.__all__
    assert _classify_akf_status is alerts_mod._classify_akf_status
    assert _classify_akf_status(40.0) == "ok"
    assert _classify_akf_status(85.0) == "warning"
    assert _classify_akf_status(95.0) == "replace"


def test_read_model_cache_slots_defaults_and_mutations() -> None:
    """``ReadModelCache`` preserves slotted layout, None defaults, and typed slot assignments."""
    expected_fields = (
        "harvest_key",
        "harvest_value",
        "prior_rates_key",
        "prior_rates_value",
        "energy_key",
        "energy_counters",
        "energy_phase_plan",
        "energy_phase_history",
        "energy_value",
    )
    cache_fields = fields(ReadModelCache)
    assert tuple(f.name for f in cache_fields) == expected_fields
    assert all("Any" not in str(f.type) for f in cache_fields)

    cache_a = ReadModelCache()
    cache_b = ReadModelCache()
    assert not hasattr(cache_a, "__dict__")
    for field_name in expected_fields:
        assert getattr(cache_a, field_name) is None

    with pytest.raises(AttributeError):
        cache_a.nonexistent_slot = 1  # type: ignore[attr-defined]

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    harvest_eval = HarvestReadinessEvaluation(
        is_relevant=True,
        reference_basis="flower_day",
        current_day=60,
        window_start_day=56,
        window_end_day=70,
        expected_harvest_day=None,
        window_status="in_window",
        progress_pct=50.0,
        trichome_trend=TrichomeTrend(0, None, None, None, None, None, "none", None, None),
        slot_window=HarvestSlotWindow("any_time", True, True, None, None, 0.0, None),
        drying_readiness=DryingReadinessAssessment("no_lung_room", None, None),
        harvest_ready_marked=False,
        slot_trigger_eligible=False,
    )
    counters = PersistentCounters()
    phase_plan = MappingProxyType({"early_veg": 14})
    phase_history = (PhaseRecord(phase="seedling", started_at=now),)
    projection = RunEnergyProjection(
        None, elapsed_hours=2.0, phase_day=1, assumed_remaining_days=60
    )

    cache_a.harvest_key = (1, now)
    cache_a.harvest_value = harvest_eval
    cache_a.prior_rates_key = ("photoperiod", ())
    cache_a.prior_rates_value = {"early_veg": 1.25}
    cache_a.energy_key = ("rev", 1)
    cache_a.energy_counters = counters
    cache_a.energy_phase_plan = phase_plan
    cache_a.energy_phase_history = phase_history
    cache_a.energy_value = projection

    assert cache_a.harvest_value is harvest_eval
    assert cache_a.prior_rates_value == {"early_veg": 1.25}
    assert cache_a.energy_counters is counters
    assert cache_a.energy_phase_plan is phase_plan
    assert cache_a.energy_phase_history == phase_history
    assert cache_a.energy_value is projection
    assert cache_b == ReadModelCache()


def _iter_runtime_imports(tree: ast.Module) -> list[ast.ImportFrom]:
    """Return top-level ``ImportFrom`` nodes executed at runtime (excluding ``TYPE_CHECKING``)."""
    imports: list[ast.ImportFrom] = []
    for node in tree.body:
        if isinstance(node, ast.ImportFrom):
            imports.append(node)
        elif (
            isinstance(node, ast.If)
            and isinstance(node.test, ast.Name)
            and node.test.id == "TYPE_CHECKING"
        ):
            continue
        else:
            for child in ast.walk(node):
                if isinstance(child, ast.ImportFrom):
                    imports.append(child)
    return imports


def test_read_models_submodules_do_not_runtime_import_package_init() -> None:
    """Submodules avoid runtime imports from ``read_models.__init__`` to prevent import cycles."""
    for sub_name in ("alerts.py", "energy.py", "harvest.py"):
        tree = ast.parse((READ_MODELS_DIR / sub_name).read_text(encoding="utf-8"))
        for imp in _iter_runtime_imports(tree):
            is_package_self_import = imp.level == 1 and imp.module is None
            assert not is_package_self_import, (
                f"{sub_name} must not runtime-import from read_models.__init__ (line {imp.lineno})"
            )
