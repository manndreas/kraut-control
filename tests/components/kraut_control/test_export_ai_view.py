"""Unit tests for strict allowlist AI export projection in ``runs/export/ai_view.py``."""

from __future__ import annotations

import copy
from types import MappingProxyType
from typing import Any

import pytest

from custom_components.kraut_control.runs.export import (
    ai_view as ai_view_mod,
)
from custom_components.kraut_control.runs.export import (
    build_ai_export_view,
    format_export_markdown,
)
from custom_components.kraut_control.runs.export.ai_view import (
    _AI_DAILY_STAT_KEYS,
    _AI_DAY_NIGHT_SUMMARY_KEYS,
    _AI_GROWBOX_KEYS,
    _AI_PHASE_BASE_KEYS,
    _AI_PHASE_ENERGY_KEYS,
    _AI_RUN_BASE_KEYS,
    _AI_RUN_ENERGY_KEYS,
    _AI_STAT_METRIC_KEYS,
)
from custom_components.kraut_control.runs.export_schema import (
    AiExportGrowbox,
    AiExportMetricStatistics,
    AiExportPayload,
    AiExportRunBase,
    AiExportRunEnergy,
    ExportDailyStatRow,
    ExportDayNightSummary,
    ExportGrowbox,
    ExportMetricStatistics,
    ExportPhase,
    ExportRun,
)


def _sample_full_payload() -> dict[str, Any]:
    """Build a representative export payload containing both allowlisted and private fields."""
    return {
        "$schema": "https://example.invalid/grow-report.v1.schema.json",
        "schema_version": 1,
        "exported_at": "2026-06-15T12:00:00+00:00",
        "run_selection": "current",
        "statistics_available": True,
        "statistics_source": "recorder_lts",
        "statistics_resolution": "hour",
        "statistics_warning": "Partial coverage",
        "setup_advisor": {"growbox": "Tent Alpha", "capabilities": [], "recommendations": []},
        "setup_summary": {"internal_tier": "T4"},
        "future_top_level_secret": "must-not-leak-top",
        "growbox": {
            "entry_id": "01SECRETENTRYID0000000001",
            "name": "Tent Alpha",
            "genetics_type": "photoperiod",
            "active_phase": "late_flower",
            "operating_mode": "autopilot",
            "archived_runs_count": 3,
            "future_growbox_secret": "must-not-leak-growbox",
        },
        "runs": [
            {
                "run_id": "run-001",
                "run_number": 1,
                "run_name": "Summer Run",
                "display_name": "Summer Run (Northern Kraut)",
                "status": "active",
                "run_type": "mother",
                "active_phase": "late_flower",
                "genetics_type": "photoperiod",
                "cultivar": "Northern Kraut",
                "breeder": "Alpine Seeds",
                "plant_count": 2,
                "substrate_note": "Coco 70/30",
                "source_mother_entry_id": "01SECRETMOTHERENTRYID0001",
                "source_mother_run_id": "run-002",
                "source_mother_label": "Private Mother Room #1",
                "total_cuttings_taken": 14,
                "dry_yield_grams": 185.5,
                "yield_grams_per_kwh": 1.48,
                "expected_harvest_day": 65,
                "started_at": "2026-04-15T06:00:00+00:00",
                "finished_at": None,
                "total_days": 61,
                "flower_days": 40,
                "drying_days": None,
                "drying_energy_kwh": 3.4,
                "drying_finished_at": None,
                "total_energy_kwh": 125.0,
                "role_energy_kwh": {"grow_light": 95.0, "exhaust_fan": 30.0},
                "electricity_price_per_kwh": 0.34,
                "estimated_cost": 42.5,
                "currency": "EUR",
                "average_stability_score": 94.2,
                "phase_history": [
                    {
                        "phase": "early_veg",
                        "started_at": "2026-04-15T06:00:00+00:00",
                        "ended_at": "2026-05-06T06:00:00+00:00",
                        "duration_days": 21,
                        "custom_recipe_name": "Gentle Veg",
                        "energy_kwh": 32.5,
                        "secret_phase_field": "must-not-leak-phase",
                    },
                    {
                        "phase": "late_flower",
                        "started_at": "2026-05-06T06:00:00+00:00",
                        "ended_at": None,
                        "duration_days": 40,
                        "custom_recipe_name": None,
                        "energy_kwh": 92.5,
                    },
                ],
                "snapshots": [{"file_path": "snapshots/tent_alpha/day060.jpg"}],
                "journal": [{"entry_id": "j-1", "text": "Private grower note"}],
                "timelapse_paths": {"primary": "snapshots/tent_alpha/timelapse.gif"},
                "notes": "Private run notes with location details",
                "export_path": "/config/kraut_control_exports/report.json",
                "future_run_secret": "must-not-leak-run",
                "statistics": {
                    "canopy_temperature": {
                        "entity_id": "sensor.basement_tent_canopy_temperature",
                        "unit": "°C",
                        "samples": 48,
                        "min": 20.5,
                        "mean": 24.1,
                        "max": 26.8,
                        "total_change": None,
                        "coverage_pct": 99.0,
                        "daily": [
                            {
                                "date": "2026-06-14",
                                "min": 20.5,
                                "mean": 24.0,
                                "max": 26.5,
                                "change": 0.1,
                                "entity_id": "sensor.daily_secret",
                                "future_daily_secret": "must-not-leak-daily",
                            },
                            {
                                "date": "2026-06-15",
                                "min": 21.0,
                                "mean": 24.2,
                                "max": 26.8,
                            },
                        ],
                        "hourly": [{"t": "2026-06-15T11:00:00+00:00", "mean": 24.2}],
                        "day_night_daily": [{"date": "2026-06-15"}],
                        "day_night_summary": {
                            "day_min": 23.0,
                            "day_mean": 25.0,
                            "day_max": 26.8,
                            "day_samples": 24,
                            "night_min": 20.5,
                            "night_mean": 21.8,
                            "night_max": 23.1,
                            "night_samples": 24,
                            "day_night_delta": 3.2,
                            "entity_id": "sensor.dn_secret",
                            "future_dn_secret": "must-not-leak-dn",
                        },
                        "future_metric_secret": "must-not-leak-metric",
                    },
                    "canopy_humidity": {
                        "entity_id": "sensor.basement_tent_canopy_humidity",
                        "unit": "%",
                        "samples": 48,
                        "min": 44.0,
                        "mean": 49.5,
                        "max": 55.0,
                        "total_change": None,
                        "coverage_pct": 98.0,
                        "daily": [{"date": "2026-06-15", "mean": 49.5}],
                    },
                    "run_energy": {
                        "entity_id": "sensor.basement_tent_run_energy",
                        "unit": "kWh",
                        "samples": 48,
                        "min": 0.0,
                        "mean": 2.6,
                        "max": 125.0,
                        "total_change": 125.0,
                        "coverage_pct": 100.0,
                        "daily": [{"date": "2026-06-15", "change": 4.2}],
                    },
                    "lung_room_temperature": {
                        "entity_id": "sensor.basement_room_temperature",
                        "unit": "°C",
                        "samples": 48,
                        "min": 18.5,
                        "mean": 20.2,
                        "max": 21.9,
                        "total_change": None,
                        "coverage_pct": 96.0,
                        "daily": [{"date": "2026-06-15", "mean": 20.2}],
                    },
                    "lung_room_humidity": {
                        "entity_id": "sensor.basement_room_humidity",
                        "unit": "%",
                        "samples": 48,
                        "min": 42.0,
                        "mean": 46.0,
                        "max": 50.0,
                        "total_change": None,
                        "coverage_pct": 96.0,
                        "daily": [{"date": "2026-06-15", "mean": 46.0}],
                    },
                    "soil_moisture_coco_bed": {
                        "entity_id": "sensor.basement_tent_soil_moisture",
                        "unit": "%",
                        "samples": 48,
                        "min": 38.0,
                        "mean": 44.5,
                        "max": 52.0,
                        "total_change": None,
                        "coverage_pct": 95.0,
                        "daily": [{"date": "2026-06-15", "mean": 44.5}],
                    },
                    "unknown_internal_metric": {
                        "entity_id": "sensor.secret_meter",
                        "mean": 999.0,
                    },
                },
            }
        ],
    }


def test_allowlist_constants_align_with_export_schema_and_exclude_private_fields() -> None:
    """Module exports and allowlist tuples match TypedDict contracts and omit sensitive fields."""
    assert ai_view_mod.__all__ == ["build_ai_export_view"]

    assert _AI_GROWBOX_KEYS == tuple(AiExportGrowbox.__annotations__)
    assert _AI_RUN_BASE_KEYS == tuple(AiExportRunBase.__annotations__)
    assert _AI_RUN_ENERGY_KEYS == tuple(AiExportRunEnergy.__annotations__)
    assert _AI_STAT_METRIC_KEYS == tuple(AiExportMetricStatistics.__annotations__)

    assert set(_AI_GROWBOX_KEYS) < set(ExportGrowbox.__annotations__)
    assert set(_AI_RUN_BASE_KEYS) < set(ExportRun.__annotations__)
    assert set(_AI_RUN_ENERGY_KEYS) < set(ExportRun.__annotations__)
    assert set(_AI_STAT_METRIC_KEYS) < set(ExportMetricStatistics.__annotations__)

    assert set(_AI_PHASE_BASE_KEYS) < set(ExportPhase.__annotations__)
    assert set(_AI_PHASE_BASE_KEYS + _AI_PHASE_ENERGY_KEYS) == set(ExportPhase.__annotations__)
    assert "energy_kwh" not in _AI_PHASE_BASE_KEYS
    assert set(_AI_DAILY_STAT_KEYS) == set(ExportDailyStatRow.__annotations__)
    assert set(_AI_DAY_NIGHT_SUMMARY_KEYS) == set(ExportDayNightSummary.__annotations__)

    for forbidden_growbox in ("entry_id", "operating_mode", "archived_runs_count"):
        assert forbidden_growbox not in _AI_GROWBOX_KEYS

    for forbidden_run in (
        "electricity_price_per_kwh",
        "role_energy_kwh",
        "export_path",
        "notes",
        "journal",
        "snapshots",
        "timelapse_paths",
        "drying_finished_at",
        "expected_harvest_day",
        "source_mother_entry_id",
        "source_mother_run_id",
        "source_mother_label",
    ):
        assert forbidden_run not in _AI_RUN_BASE_KEYS
        assert forbidden_run not in _AI_RUN_ENERGY_KEYS

    for forbidden_metric in ("entity_id", "hourly", "day_night_daily"):
        assert forbidden_metric not in _AI_STAT_METRIC_KEYS


def test_privacy_allowlist_strips_sensitive_and_unknown_fields_at_every_level() -> None:
    """Only allowlisted fields survive projection, and section flags gate optional data."""
    payload = _sample_full_payload()

    minimal = build_ai_export_view(
        payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    assert set(minimal) == {"exported_at", "growbox", "runs"}
    assert minimal["exported_at"] == "2026-06-15T12:00:00+00:00"
    assert minimal["growbox"] == {
        "name": "Tent Alpha",
        "genetics_type": "photoperiod",
        "active_phase": "late_flower",
    }

    min_run = minimal["runs"][0]
    assert set(min_run) == set(_AI_RUN_BASE_KEYS) | {"statistics"}
    for energy_key in _AI_RUN_ENERGY_KEYS:
        assert energy_key not in min_run
    for private_key in (
        "electricity_price_per_kwh",
        "role_energy_kwh",
        "export_path",
        "notes",
        "journal",
        "snapshots",
        "timelapse_paths",
        "drying_finished_at",
        "expected_harvest_day",
        "source_mother_entry_id",
        "source_mother_run_id",
        "source_mother_label",
        "future_run_secret",
    ):
        assert private_key not in min_run

    # phase_history strips energy_kwh when include_energy=False and drops unallowlisted keys.
    assert min_run["phase_history"] == [
        {
            "phase": "early_veg",
            "started_at": "2026-04-15T06:00:00+00:00",
            "ended_at": "2026-05-06T06:00:00+00:00",
            "duration_days": 21,
            "custom_recipe_name": "Gentle Veg",
        },
        {
            "phase": "late_flower",
            "started_at": "2026-05-06T06:00:00+00:00",
            "ended_at": None,
            "duration_days": 40,
            "custom_recipe_name": None,
        },
    ]
    assert set(min_run["statistics"]) == {"canopy_temperature", "canopy_humidity"}

    temp_stat = min_run["statistics"]["canopy_temperature"]
    assert set(temp_stat) == set(_AI_STAT_METRIC_KEYS)
    assert "entity_id" not in temp_stat
    assert "hourly" not in temp_stat
    assert "day_night_daily" not in temp_stat
    assert "future_metric_secret" not in temp_stat
    assert temp_stat["daily"] == [
        {"date": "2026-06-14", "min": 20.5, "mean": 24.0, "max": 26.5, "change": 0.1},
        {"date": "2026-06-15", "min": 21.0, "mean": 24.2, "max": 26.8},
    ]
    assert temp_stat["day_night_summary"] == {
        "day_min": 23.0,
        "day_mean": 25.0,
        "day_max": 26.8,
        "day_samples": 24,
        "night_min": 20.5,
        "night_mean": 21.8,
        "night_max": 23.1,
        "night_samples": 24,
        "day_night_delta": 3.2,
    }

    # Toggle each optional section independently.
    energy_only = build_ai_export_view(
        payload,
        include_energy=True,
        include_lung_room=False,
        include_irrigation=False,
    )
    e_run = energy_only["runs"][0]
    assert set(_AI_RUN_ENERGY_KEYS) <= set(e_run)
    assert "electricity_price_per_kwh" not in e_run
    assert "role_energy_kwh" not in e_run
    assert e_run["phase_history"][0]["energy_kwh"] == 32.5
    assert "secret_phase_field" not in e_run["phase_history"][0]
    assert set(e_run["statistics"]) == {"canopy_temperature", "canopy_humidity", "run_energy"}

    lung_only = build_ai_export_view(
        payload,
        include_energy=False,
        include_lung_room=True,
        include_irrigation=False,
    )
    assert set(lung_only["runs"][0]["statistics"]) == {
        "canopy_temperature",
        "canopy_humidity",
        "lung_room_temperature",
        "lung_room_humidity",
    }

    irrigation_only = build_ai_export_view(
        payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=True,
    )
    assert set(irrigation_only["runs"][0]["statistics"]) == {
        "canopy_temperature",
        "canopy_humidity",
        "soil_moisture_coco_bed",
    }

    # Enabling all sections still excludes unknown metrics and all private fields.
    full = build_ai_export_view(
        payload,
        include_energy=True,
        include_lung_room=True,
        include_irrigation=True,
    )
    assert set(full["runs"][0]["statistics"]) == {
        "canopy_temperature",
        "canopy_humidity",
        "run_energy",
        "lung_room_temperature",
        "lung_room_humidity",
        "soil_moisture_coco_bed",
    }
    assert "unknown_internal_metric" not in full["runs"][0]["statistics"]


def test_returned_view_is_isolated_from_caller_payload_mutations() -> None:
    """Mutating any container in the returned AI view (or source payload) cannot alias the other."""
    payload = _sample_full_payload()
    original_snapshot = copy.deepcopy(payload)

    ai_view = build_ai_export_view(
        payload,
        include_energy=True,
        include_lung_room=True,
        include_irrigation=True,
    )
    view_snapshot = copy.deepcopy(ai_view)

    # Mutate every nested mutable container inside ai_view.
    ai_view["growbox"]["name"] = "MUTATED"
    ai_view["runs"][0]["run_id"] = "MUTATED"
    ai_view["runs"][0]["phase_history"][0]["phase"] = "drying"
    ai_view["runs"][0]["phase_history"].append(
        {
            "phase": "curing",
            "started_at": "2026-07-01T00:00:00+00:00",
            "ended_at": None,
            "duration_days": 1,
            "custom_recipe_name": None,
        }
    )
    temp_stats = ai_view["runs"][0]["statistics"]["canopy_temperature"]
    temp_stats["mean"] = -999.0
    temp_stats["daily"][0]["mean"] = -999.0
    temp_stats["daily"].append({"date": "2026-06-16", "mean": 1.0})
    temp_stats["day_night_summary"]["day_mean"] = -999.0
    ai_view["runs"][0]["statistics"]["injected"] = {"mean": 0.0}
    ai_view["runs"].append({"run_id": "injected"})

    assert payload == original_snapshot

    # Reverse direction: mutating payload after projection leaves a second AI view intact.
    ai_view_2 = build_ai_export_view(
        payload,
        include_energy=True,
        include_lung_room=True,
        include_irrigation=True,
    )
    payload["growbox"]["name"] = "CHANGED_SOURCE"
    payload["runs"][0]["phase_history"][0]["custom_recipe_name"] = "CHANGED"
    payload["runs"][0]["statistics"]["canopy_temperature"]["daily"][0]["mean"] = 0.0
    payload["runs"][0]["statistics"]["canopy_temperature"]["day_night_summary"]["day_mean"] = 0.0
    assert ai_view_2 == view_snapshot

    # Read-only MappingProxyType and tuple inputs also project cleanly.
    frozen_payload = MappingProxyType(
        {
            "exported_at": "2026-06-15T12:00:00+00:00",
            "growbox": MappingProxyType(
                {"name": "Frozen Tent", "genetics_type": "autoflower", "active_phase": "stretch"}
            ),
            "runs": (
                MappingProxyType(
                    {
                        "run_id": "run-frozen",
                        "phase_history": (
                            MappingProxyType({"phase": "stretch", "duration_days": 10}),
                        ),
                        "statistics": MappingProxyType(
                            {
                                "canopy_temperature": MappingProxyType(
                                    {
                                        "mean": 24.5,
                                        "daily": (
                                            MappingProxyType({"date": "2026-06-15", "mean": 24.5}),
                                        ),
                                        "day_night_summary": MappingProxyType(
                                            {"day_mean": 25.0, "night_mean": 22.0}
                                        ),
                                    }
                                )
                            }
                        ),
                    }
                ),
            ),
        }
    )
    frozen_view = build_ai_export_view(
        frozen_payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    assert frozen_view["growbox"]["name"] == "Frozen Tent"
    assert frozen_view["runs"][0]["phase_history"] == [{"phase": "stretch", "duration_days": 10}]
    assert frozen_view["runs"][0]["statistics"]["canopy_temperature"] == {
        "mean": 24.5,
        "daily": [{"date": "2026-06-15", "mean": 24.5}],
        "day_night_summary": {"day_mean": 25.0, "night_mean": 22.0},
    }


def test_statistics_key_filtering_handles_soil_prefix_and_non_string_keys() -> None:
    """Soil moisture prefix requires a non-blank suffix and non-string keys never crash."""
    raw_stats: dict[object, object] = {
        "canopy_temperature": {"mean": 24.0},
        "soil_moisture_bed": {"mean": 42.0},
        "soil_moisture_zone_2": {"mean": 45.0},
        "soil_moisture_": {"mean": 99.0},
        "soil_moisture_   ": {"mean": 99.0},
        "soil_moisture": {"mean": 99.0},
        "SOIL_MOISTURE_bed": {"mean": 99.0},
        123: {"mean": 1.0},
        None: {"mean": 2.0},
        ("tuple", "key"): {"mean": 3.0},
        "canopy_humidity": "not-a-mapping",
        "soil_moisture_bad_val": None,
        "leaf_vpd": [1.2, 1.3],
        "run_energy": {"sum": 4.2},
    }
    payload: dict[str, object] = {
        "exported_at": "2026-06-15T12:00:00+00:00",
        "growbox": {"name": "Stat Edge Tent"},
        "runs": [{"run_id": "r1", "statistics": raw_stats}],
    }

    with_irr = build_ai_export_view(
        payload,
        include_energy=True,
        include_lung_room=False,
        include_irrigation=True,
    )
    stats_irr = with_irr["runs"][0]["statistics"]
    assert set(stats_irr) == {
        "canopy_temperature",
        "soil_moisture_bed",
        "soil_moisture_zone_2",
        "run_energy",
    }
    # Allowed metric with only unallowlisted inner keys projects to an empty dict (zero leaks).
    assert stats_irr["run_energy"] == {}

    without_irr = build_ai_export_view(
        payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    assert set(without_irr["runs"][0]["statistics"]) == {"canopy_temperature"}


@pytest.mark.parametrize(
    "bad_runs",
    [
        None,
        "run-001",
        b"run-001",
        bytearray(b"run-001"),
        {"run_id": "run-001"},
        42,
        True,
    ],
)
def test_malformed_runs_collection_yields_empty_runs_list(bad_runs: object) -> None:
    """Non-sequence or bare text/bytes ``runs`` values never crash or iterate characters."""
    payload: dict[str, object] = {
        "exported_at": "2026-06-15T12:00:00+00:00",
        "growbox": {"name": "Tent"},
        "runs": bad_runs,
    }
    view = build_ai_export_view(
        payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    assert view["runs"] == []


@pytest.mark.parametrize(
    ("bad_exported_at", "bad_growbox"),
    [
        (None, None),
        (12345, "name"),
        ({"secret": "leak"}, ["Tent"]),
        (["2026-06-15"], 99),
    ],
)
def test_malformed_top_level_fields_default_safely(
    bad_exported_at: object,
    bad_growbox: object,
) -> None:
    """Missing or wrong-typed ``exported_at`` and ``growbox`` degrade to empty safe defaults."""
    expected_empty: AiExportPayload = {"exported_at": "", "growbox": {}, "runs": []}
    view = build_ai_export_view(
        {"exported_at": bad_exported_at, "growbox": bad_growbox},
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    assert view == expected_empty


def test_empty_and_malformed_nested_structures_skip_invalid_elements_and_non_scalars() -> None:
    """Malformed run items, nested containers, and smuggled non-scalars fail closed cleanly."""
    expected_empty: AiExportPayload = {"exported_at": "", "growbox": {}, "runs": []}
    assert (
        build_ai_export_view(
            {},
            include_energy=False,
            include_lung_room=False,
            include_irrigation=False,
        )
        == expected_empty
    )

    payload: dict[str, object] = {
        "exported_at": "2026-06-15T12:00:00+00:00",
        "growbox": {
            "name": {"nested_secret": "drop-me"},
            "genetics_type": "photoperiod",
            "active_phase": ["bad-list"],
        },
        "runs": [
            None,
            "not-a-run-mapping",
            123,
            ["also-not-a-mapping"],
            {
                "run_id": "run-empty-nested",
                "cultivar": {"smuggled": "dict"},
                "total_days": 5,
                "phase_history": [],
                "statistics": "not-a-mapping",
            },
            {
                "run_id": "run-malformed-nested",
                "phase_history": "early_veg",
                "statistics": {
                    "canopy_temperature": {
                        "mean": {"entity_id": "sensor.smuggled"},
                        "unit": "°C",
                        "daily": "2026-06-15",
                        "day_night_summary": "not-a-mapping",
                    },
                    "canopy_humidity": {
                        "unit": "%",
                        "daily": [
                            "not-a-row",
                            42,
                            {"only_secret": "drop"},
                            {"date": ["bad-non-scalar"]},
                            {"date": "2026-06-15", "mean": 51.0, "secret": "drop"},
                        ],
                        "day_night_summary": {"only_secret": "drop"},
                    },
                    "leaf_vpd": {
                        "mean": 1.15,
                        "daily": [],
                        "day_night_summary": {
                            "day_mean": {"nested": "drop"},
                            "night_mean": 0.95,
                        },
                    },
                },
            },
            {
                "run_id": "run-mixed-phases",
                "phase_history": [
                    "not-a-phase",
                    None,
                    {"only_secret": "drop"},
                    {"phase": {"smuggled": "dict"}},
                    {"phase": "early_veg", "duration_days": 14, "energy_kwh": 11.2},
                ],
                "statistics": None,
            },
        ],
    }

    view = build_ai_export_view(
        payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    assert view["growbox"] == {"genetics_type": "photoperiod"}
    assert len(view["runs"]) == 3

    r0, r1, r2 = view["runs"]
    assert r0 == {
        "run_id": "run-empty-nested",
        "total_days": 5,
        "phase_history": [],
        "statistics": {},
    }

    assert "phase_history" not in r1
    assert r1["statistics"]["canopy_temperature"] == {"unit": "°C"}
    assert r1["statistics"]["canopy_humidity"] == {
        "unit": "%",
        "daily": [{"date": "2026-06-15", "mean": 51.0}],
    }
    assert "day_night_summary" not in r1["statistics"]["canopy_humidity"]
    assert r1["statistics"]["leaf_vpd"] == {
        "mean": 1.15,
        "daily": [],
        "day_night_summary": {"night_mean": 0.95},
    }

    assert r2 == {
        "run_id": "run-mixed-phases",
        "phase_history": [{"phase": "early_veg", "duration_days": 14}],
        "statistics": {},
    }


def test_projected_ai_view_renders_clean_markdown_without_private_leaks() -> None:
    """Projected AI export payloads integrate cleanly with ``format_export_markdown``."""
    payload = _sample_full_payload()
    ai_view = build_ai_export_view(
        payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    markdown = format_export_markdown([ai_view])
    assert "## Tent Alpha" in markdown
    assert "Northern Kraut" in markdown
    assert "`canopy_temperature`" in markdown
    assert "#### Day vs. Night Climate Summary" in markdown

    for secret in (
        "01SECRETENTRYID0000000001",
        "sensor.basement_tent_canopy_temperature",
        "Private grower note",
        "Private run notes",
        "/config/kraut_control_exports/report.json",
        "timelapse.gif",
        "must-not-leak",
        "0.34",
        "42.50",
        "125.0 kWh",
        "lung_room_temperature",
        "soil_moisture_coco_bed",
    ):
        assert secret not in markdown
