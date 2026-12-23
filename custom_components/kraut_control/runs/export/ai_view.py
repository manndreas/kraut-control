"""Strict allowlist projection of run export payloads for external AI tasks."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final, cast

from ..export_schema import (
    AiExportGrowbox,
    AiExportMetricStatistics,
    AiExportPayload,
    AiExportRun,
    AiExportRunBase,
    AiExportRunEnergy,
    ExportPayload,
)
from .statistics import LUNG_STAT_KEYS, TENT_STAT_KEYS

# AI allowlists derived from export_schema.py TypedDicts so privacy filtering cannot drift
# from ExportPayload/ExportRun: journal, snapshots, notes, tariffs, and paths stay excluded.
_AI_GROWBOX_KEYS: Final[tuple[str, ...]] = tuple(AiExportGrowbox.__annotations__)
_AI_RUN_BASE_KEYS: Final[tuple[str, ...]] = tuple(AiExportRunBase.__annotations__)
_AI_RUN_ENERGY_KEYS: Final[tuple[str, ...]] = tuple(AiExportRunEnergy.__annotations__)
_AI_STAT_METRIC_KEYS: Final[tuple[str, ...]] = tuple(AiExportMetricStatistics.__annotations__)
_AI_STAT_BASE_KEYS: Final[tuple[str, ...]] = tuple(
    key for key in TENT_STAT_KEYS if key != "run_energy"
)
_AI_SOIL_STAT_PREFIX: Final = "soil_moisture_"


def build_ai_export_view(
    payload: ExportPayload | Mapping[str, Any],
    *,
    include_energy: bool,
    include_lung_room: bool,
    include_irrigation: bool,
) -> AiExportPayload:
    """Return a privacy-minimal copy of an export payload for an external AI task.

    Allowlist on purpose: a field newly added to the export stays out of AI prompts until it
    is explicitly listed here, instead of leaking through a forgotten denylist entry.
    """
    stat_keys = set(_AI_STAT_BASE_KEYS)
    if include_energy:
        stat_keys.add("run_energy")
    if include_lung_room:
        stat_keys.update(LUNG_STAT_KEYS)
    run_keys = set(_AI_RUN_BASE_KEYS)
    if include_energy:
        run_keys.update(_AI_RUN_ENERGY_KEYS)

    runs: list[AiExportRun] = []
    for run in payload.get("runs") or ():
        run_map: Mapping[str, Any] = run
        view: dict[str, Any] = {key: run_map[key] for key in run_keys if key in run_map}
        stats = run_map.get("statistics") or {}
        # Allowlist per-metric fields so HA-internal entity_ids, bulky hourly/per-day arrays,
        # and newly added export keys never leak into external AI prompts.
        view["statistics"] = {
            key: {sk: value[sk] for sk in _AI_STAT_METRIC_KEYS if sk in value}
            for key, value in stats.items()
            if isinstance(value, Mapping)
            and (key in stat_keys or (include_irrigation and key.startswith(_AI_SOIL_STAT_PREFIX)))
        }
        runs.append(cast(AiExportRun, view))
    gb_map: Mapping[str, Any] = payload["growbox"]
    return {
        "exported_at": str(payload["exported_at"]),
        "growbox": cast(
            AiExportGrowbox, {key: gb_map[key] for key in _AI_GROWBOX_KEYS if key in gb_map}
        ),
        "runs": runs,
    }
