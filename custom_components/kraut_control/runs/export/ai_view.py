"""Strict allowlist projection of run export payloads for external AI tasks."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final, TypeIs, cast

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

__all__ = ["build_ai_export_view"]

type _JsonScalar = str | int | float | bool | None

# AI allowlists derived from export_schema.py TypedDicts so privacy filtering cannot drift
# from ExportPayload/ExportRun: journal, snapshots, notes, tariffs, and paths stay excluded.
_AI_GROWBOX_KEYS: Final[tuple[str, ...]] = tuple(AiExportGrowbox.__annotations__)
_AI_RUN_BASE_KEYS: Final[tuple[str, ...]] = tuple(AiExportRunBase.__annotations__)
_AI_RUN_SCALAR_BASE_KEYS: Final[tuple[str, ...]] = tuple(
    key for key in _AI_RUN_BASE_KEYS if key != "phase_history"
)
_AI_RUN_ENERGY_KEYS: Final[tuple[str, ...]] = tuple(AiExportRunEnergy.__annotations__)
_AI_STAT_METRIC_KEYS: Final[tuple[str, ...]] = tuple(AiExportMetricStatistics.__annotations__)
_AI_STAT_METRIC_SCALAR_KEYS: Final[tuple[str, ...]] = tuple(
    key for key in _AI_STAT_METRIC_KEYS if key not in {"daily", "day_night_summary"}
)
_AI_STAT_BASE_KEYS: Final[frozenset[str]] = frozenset(
    key for key in TENT_STAT_KEYS if key != "run_energy"
)
_AI_STAT_ENERGY_KEYS: Final[frozenset[str]] = frozenset({"run_energy"})
_AI_LUNG_STAT_KEYS: Final[frozenset[str]] = frozenset(LUNG_STAT_KEYS)
_AI_SOIL_STAT_PREFIX: Final = "soil_moisture_"

# Nested export shapes lack dedicated AiExport* TypedDicts; explicit allowlists prevent newly
# added fields on ExportPhase/ExportDailyStatRow/ExportDayNightSummary from leaking into prompts.
_AI_PHASE_BASE_KEYS: Final[tuple[str, ...]] = (
    "phase",
    "started_at",
    "ended_at",
    "duration_days",
    "custom_recipe_name",
)
_AI_PHASE_ENERGY_KEYS: Final[tuple[str, ...]] = ("energy_kwh",)
_AI_DAILY_STAT_KEYS: Final[tuple[str, ...]] = (
    "date",
    "min",
    "mean",
    "max",
    "change",
)
_AI_DAY_NIGHT_SUMMARY_KEYS: Final[tuple[str, ...]] = (
    "day_min",
    "day_mean",
    "day_max",
    "day_samples",
    "night_min",
    "night_mean",
    "night_max",
    "night_samples",
    "day_night_delta",
)


def _is_non_text_sequence(value: object) -> TypeIs[Sequence[object]]:
    return isinstance(value, Sequence) and not isinstance(value, (str, bytes, bytearray))


def _is_scalar(value: object) -> TypeIs[_JsonScalar]:
    return value is None or isinstance(value, (str, int, float))


def _project_scalars(
    source: Mapping[object, object],
    keys: tuple[str, ...],
) -> dict[str, object]:
    return {key: value for key in keys if key in source and _is_scalar(value := source[key])}


def _project_scalar_rows(
    raw_rows: Sequence[object],
    keys: tuple[str, ...],
) -> list[dict[str, object]]:
    projected: list[dict[str, object]] = []
    for row in raw_rows:
        if not isinstance(row, Mapping):
            continue
        item = _project_scalars(row, keys)
        if item:
            projected.append(item)
    return projected


def _is_allowed_stat_key(
    key: object,
    *,
    stat_keys: frozenset[str],
    include_irrigation: bool,
) -> TypeIs[str]:
    if not isinstance(key, str):
        return False
    if key in stat_keys:
        return True
    if not include_irrigation or not key.startswith(_AI_SOIL_STAT_PREFIX):
        return False
    return bool(key.removeprefix(_AI_SOIL_STAT_PREFIX).strip())


def _project_metric_statistics(
    metric_map: Mapping[object, object],
) -> AiExportMetricStatistics:
    # Defensively copy nested containers so caller payloads stay isolated and private subfields
    # cannot slip through.
    projected = _project_scalars(metric_map, _AI_STAT_METRIC_SCALAR_KEYS)
    if "daily" in metric_map and _is_non_text_sequence(raw_daily := metric_map["daily"]):
        projected["daily"] = _project_scalar_rows(raw_daily, _AI_DAILY_STAT_KEYS)
    if "day_night_summary" in metric_map and isinstance(
        raw_dn := metric_map["day_night_summary"], Mapping
    ):
        dn_projected = _project_scalars(raw_dn, _AI_DAY_NIGHT_SUMMARY_KEYS)
        if dn_projected:
            projected["day_night_summary"] = dn_projected
    return cast(AiExportMetricStatistics, projected)


def _project_run(
    run_map: Mapping[object, object],
    *,
    run_scalar_keys: tuple[str, ...],
    phase_keys: tuple[str, ...],
    stat_keys: frozenset[str],
    include_irrigation: bool,
) -> AiExportRun:
    view = _project_scalars(run_map, run_scalar_keys)
    if "phase_history" in run_map and _is_non_text_sequence(
        raw_history := run_map["phase_history"]
    ):
        view["phase_history"] = _project_scalar_rows(raw_history, phase_keys)

    raw_stats = run_map.get("statistics")
    stats_out: dict[str, AiExportMetricStatistics] = {}
    if isinstance(raw_stats, Mapping):
        # Allowlist per-metric fields so HA-internal entity_ids, bulky hourly/per-day arrays,
        # and newly added export keys never leak into external AI prompts.
        for key, value in raw_stats.items():
            if isinstance(value, Mapping) and _is_allowed_stat_key(
                key,
                stat_keys=stat_keys,
                include_irrigation=include_irrigation,
            ):
                stats_out[key] = _project_metric_statistics(value)
    view["statistics"] = stats_out
    return cast(AiExportRun, view)


def build_ai_export_view(
    payload: ExportPayload | Mapping[str, object],
    *,
    include_energy: bool,
    include_lung_room: bool,
    include_irrigation: bool,
) -> AiExportPayload:
    """Return a privacy-minimal copy of an export payload for an external AI task.

    Allowlist on purpose: a field newly added to the export stays out of AI prompts until it
    is explicitly listed here, instead of leaking through a forgotten denylist entry.
    """
    stat_keys = _AI_STAT_BASE_KEYS
    if include_energy:
        stat_keys = stat_keys | _AI_STAT_ENERGY_KEYS
    if include_lung_room:
        stat_keys = stat_keys | _AI_LUNG_STAT_KEYS

    run_scalar_keys = (
        _AI_RUN_SCALAR_BASE_KEYS + _AI_RUN_ENERGY_KEYS
        if include_energy
        else _AI_RUN_SCALAR_BASE_KEYS
    )
    phase_keys = (
        _AI_PHASE_BASE_KEYS + _AI_PHASE_ENERGY_KEYS if include_energy else _AI_PHASE_BASE_KEYS
    )

    runs: list[AiExportRun] = []
    raw_runs = payload.get("runs")
    if _is_non_text_sequence(raw_runs):
        for run in raw_runs:
            if isinstance(run, Mapping):
                runs.append(
                    _project_run(
                        run,
                        run_scalar_keys=run_scalar_keys,
                        phase_keys=phase_keys,
                        stat_keys=stat_keys,
                        include_irrigation=include_irrigation,
                    )
                )

    raw_exported_at = payload.get("exported_at")
    exported_at = raw_exported_at if isinstance(raw_exported_at, str) else ""

    raw_growbox = payload.get("growbox")
    growbox = (
        cast(AiExportGrowbox, _project_scalars(raw_growbox, _AI_GROWBOX_KEYS))
        if isinstance(raw_growbox, Mapping)
        else cast(AiExportGrowbox, {})
    )
    return {
        "exported_at": exported_at,
        "growbox": growbox,
        "runs": runs,
    }
