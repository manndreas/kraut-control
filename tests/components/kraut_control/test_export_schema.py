"""Contract & JSON Schema validation tests for KrautControl grow-report exports."""

from __future__ import annotations

import ast
import json
import typing
import zipfile
from collections.abc import Mapping
from dataclasses import replace as dc_replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from syrupy.assertion import SnapshotAssertion

from custom_components.kraut_control.advisors.setup import (
    ADVISOR_STATUS_BOTTLENECK,
    ADVISOR_STATUS_NONE,
    ADVISOR_STATUS_NOT_NEEDED,
    ADVISOR_STATUS_ROOM_OK,
    IMPORTANCE_CORE,
    IMPORTANCE_HIGH,
    IMPORTANCE_NOT_NEEDED,
    IMPORTANCE_OPTIONAL,
    IMPORTANCE_SITUATIONAL,
    STAGE_FULL,
    STAGE_MONITORING,
    STAGE_PRECISION,
    STAGE_STARTER,
    TIER_CODES,
)
from custom_components.kraut_control.const import (
    EXPORT_DIR_NAME,
    JOURNAL_PRESET_TAGS,
    SNAPSHOTS_SUBDIR_NAME,
    STATISTICS_RESOLUTIONS,
    STATISTICS_SOURCE_RECORDER_LTS,
)
from custom_components.kraut_control.docs_links import docs_git_ref, export_schema_url
from custom_components.kraut_control.engine.climate_series import LightPeriod
from custom_components.kraut_control.engine.models import (
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PriorityTier,
    UnmetDemandCounters,
)
from custom_components.kraut_control.frontend.export_zip_view import (
    _write_export_zip_to_tempfile,
)
from custom_components.kraut_control.persistence import (
    AiJournalMetadata,
    JournalMedia,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    TrichomeReading,
)
from custom_components.kraut_control.runs import export_schema as export_schema_mod
from custom_components.kraut_control.runs.export import (
    EXPORT_SCHEMA_VERSION,
    RUN_SELECTION_ALL,
    RUN_SELECTION_CURRENT,
    RUN_SELECTION_LATEST,
    async_build_growbox_export,
    build_ai_export_view,
)
from custom_components.kraut_control.runs.export.ai_view import (
    _AI_GROWBOX_KEYS,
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
    ExportGeneticsType,
    ExportGrowbox,
    ExportGrowthPhase,
    ExportJournalCategory,
    ExportJournalEntry,
    ExportLightPeriod,
    ExportMediaSource,
    ExportMetricStatistics,
    ExportOperatingMode,
    ExportPayload,
    ExportRecommendationPriority,
    ExportRun,
    ExportRunStatus,
    ExportSetupAdvisor,
    ExportSetupAdvisorStatus,
    ExportSetupImportance,
    ExportSetupStage,
    ExportSetupTier,
    ExportSetupTierCode,
    ExportStatisticsResolution,
    ExportStatisticsSource,
)
from tools import generate_export_schema as schema_gen
from tools.generate_export_schema import (
    OUTPUT_PATH,
    SCHEMA_DRAFT_URL,
    SCHEMA_SOURCE_PATH,
    generate_schema_json,
)

from ._helpers import assert_matches_typeddict, create_tent


def _resolve_ref(ref: str, root: Mapping[str, Any]) -> Mapping[str, Any]:
    assert ref.startswith("#/$defs/"), f"Unsupported $ref: {ref}"
    name = ref.removeprefix("#/$defs/")
    defs = root["$defs"]
    assert name in defs, f"Missing $defs entry: {name}"
    target = defs[name]
    assert isinstance(target, Mapping)
    return target


def _matches_json_type(value: Any, expected: str) -> bool:
    if expected == "null":
        return value is None
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected == "string":
        return isinstance(value, str)
    if expected == "array":
        return isinstance(value, list)
    if expected == "object":
        return isinstance(value, dict)
    raise AssertionError(f"Unsupported JSON Schema type: {expected}")


def _validate_format(value: str, fmt: str, path: str) -> None:
    if fmt == "date-time":
        parsed = datetime.fromisoformat(value)
        assert parsed.tzinfo is not None, f"{path}: date-time must include timezone offset: {value}"
    elif fmt == "date":
        date.fromisoformat(value)
    elif fmt == "uri":
        assert value.startswith(("https://", "http://")), f"{path}: invalid URI: {value}"
    else:
        raise AssertionError(f"{path}: unsupported format: {fmt}")


def _validate_object_node(
    instance: dict[str, Any],
    schema: Mapping[str, Any],
    *,
    root: Mapping[str, Any],
    path: str,
) -> None:
    for req_key in schema.get("required", ()):
        assert req_key in instance, f"{path}: missing required key {req_key!r}"
    props = schema.get("properties", {})
    add_props = schema.get("additionalProperties", True)
    for key, val in instance.items():
        child_path = f"{path}.{key}"
        if key in props:
            _validate_against_schema(val, props[key], root=root, path=child_path)
        elif add_props is False:
            raise AssertionError(f"{child_path}: additional property not allowed")
        elif isinstance(add_props, Mapping):
            _validate_against_schema(val, add_props, root=root, path=child_path)


def _validate_scalar_constraints(
    instance: Any,
    schema: Mapping[str, Any],
    path: str,
) -> None:
    if "type" in schema:
        allowed_types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        assert any(_matches_json_type(instance, t) for t in allowed_types), (
            f"{path}: expected type {allowed_types}, got {type(instance).__name__} ({instance!r})"
        )
    if "const" in schema:
        assert instance == schema["const"], (
            f"{path}: expected const {schema['const']!r}, got {instance!r}"
        )
    if "enum" in schema:
        assert instance in schema["enum"], f"{path}: {instance!r} not in enum {schema['enum']!r}"
    if isinstance(instance, str) and "format" in schema:
        _validate_format(instance, schema["format"], path)
    if isinstance(instance, (int, float)) and not isinstance(instance, bool):
        if "minimum" in schema:
            assert instance >= schema["minimum"], (
                f"{path}: {instance} < minimum {schema['minimum']}"
            )
        if "maximum" in schema:
            assert instance <= schema["maximum"], (
                f"{path}: {instance} > maximum {schema['maximum']}"
            )


def _validate_against_schema(
    instance: Any,
    schema: Mapping[str, Any],
    *,
    root: Mapping[str, Any],
    path: str = "$",
) -> None:
    """Validate an export instance against a JSON Schema Draft 2020-12 document."""
    if "$ref" in schema:
        _validate_against_schema(
            instance,
            _resolve_ref(schema["$ref"], root),
            root=root,
            path=path,
        )
        return

    if "anyOf" in schema:
        errors: list[str] = []
        for idx, branch in enumerate(schema["anyOf"]):
            try:
                _validate_against_schema(instance, branch, root=root, path=f"{path}|anyOf[{idx}]")
                return
            except AssertionError as err:
                errors.append(str(err))
        raise AssertionError(f"{path}: value {instance!r} matched no anyOf branch: {errors}")

    _validate_scalar_constraints(instance, schema, path)

    if isinstance(instance, list) and "items" in schema:
        for idx, item in enumerate(instance):
            _validate_against_schema(item, schema["items"], root=root, path=f"{path}[{idx}]")

    if isinstance(instance, dict):
        _validate_object_node(instance, schema, root=root, path=path)


def _assert_payload_matches_typeddicts(payload: Mapping[str, Any]) -> None:
    assert_matches_typeddict(payload, ExportPayload, label="export_payload")


def _literal_values(alias: Any) -> set[str]:
    return set(typing.get_args(alias.__value__))


def test_generated_export_schema_is_in_sync_and_valid_draft_2020_12(tmp_path: Path) -> None:
    """Committed ``docs/schemas/grow-report.v1.schema.json`` must match ``export_schema.py``."""
    expected = generate_schema_json()
    actual = OUTPUT_PATH.read_text(encoding="utf-8")
    assert actual == expected, (
        "docs/schemas/grow-report.v1.schema.json is out of sync — run `make export-schema`"
    )
    assert schema_gen.main(["--check"]) == 0

    parsed = json.loads(actual)
    assert parsed["$schema"] == SCHEMA_DRAFT_URL
    assert parsed["additionalProperties"] is True
    assert parsed["properties"]["schema_version"] == {"type": "integer", "const": 1}
    assert parsed["properties"]["$schema"] == {"type": "string", "format": "uri"}

    # Verify --check returns non-zero on drift without mutating the target file.
    stale_out = tmp_path / "grow-report.v1.schema.json"
    stale_out.write_text("{}\n", encoding="utf-8")
    orig_out = schema_gen.OUTPUT_PATH
    orig_root = schema_gen.REPO_ROOT
    try:
        schema_gen.OUTPUT_PATH = stale_out
        schema_gen.REPO_ROOT = tmp_path
        assert schema_gen.main(["--check"]) == 1
        assert stale_out.read_text(encoding="utf-8") == "{}\n"
    finally:
        schema_gen.OUTPUT_PATH = orig_out
        schema_gen.REPO_ROOT = orig_root

    # Verify release-pinned $schema URL helper matches docs_git_ref().
    expected_url = (
        f"https://raw.githubusercontent.com/manndreas/kraut-control/"
        f"{docs_git_ref()}/docs/schemas/grow-report.v1.schema.json"
    )
    assert export_schema_url(EXPORT_SCHEMA_VERSION) == expected_url


def test_export_schema_enums_and_ai_allowlists_stay_in_sync() -> None:
    """Export schema enums match runtime enums and AI allowlists stay strict subsets."""
    assert _literal_values(ExportGrowthPhase) == {p.value for p in GrowthPhase}
    assert _literal_values(ExportOperatingMode) == {m.value for m in OperatingMode}
    assert _literal_values(ExportGeneticsType) == {g.value for g in GeneticsType}
    assert _literal_values(ExportJournalCategory) == set(JOURNAL_PRESET_TAGS)
    assert _literal_values(ExportSetupTier) == set(TIER_CODES)
    assert _literal_values(ExportSetupTierCode) == set(TIER_CODES.values())
    assert _literal_values(ExportSetupImportance) == {
        IMPORTANCE_CORE,
        IMPORTANCE_HIGH,
        IMPORTANCE_SITUATIONAL,
        IMPORTANCE_OPTIONAL,
        IMPORTANCE_NOT_NEEDED,
    }
    assert _literal_values(ExportSetupAdvisorStatus) == {
        ADVISOR_STATUS_NONE,
        ADVISOR_STATUS_NOT_NEEDED,
        ADVISOR_STATUS_ROOM_OK,
        ADVISOR_STATUS_BOTTLENECK,
    }
    assert _literal_values(ExportSetupStage) == {
        STAGE_MONITORING,
        STAGE_STARTER,
        STAGE_PRECISION,
        STAGE_FULL,
    }
    assert _literal_values(ExportRecommendationPriority) == {
        f"P{int(tier)}" for tier in PriorityTier
    }
    assert _literal_values(ExportStatisticsResolution) == set(STATISTICS_RESOLUTIONS)
    assert _literal_values(ExportStatisticsSource) == {STATISTICS_SOURCE_RECORDER_LTS}
    assert _literal_values(ExportLightPeriod) == _literal_values(LightPeriod)
    assert _literal_values(ExportMediaSource) == {"camera", "upload"}
    assert _literal_values(ExportRunStatus) == {"active", "completed"}

    # AI allowlists are derived from export_schema.py TypedDicts and strictly subset Export*.
    assert _AI_GROWBOX_KEYS == tuple(AiExportGrowbox.__annotations__)
    assert _AI_RUN_BASE_KEYS == tuple(AiExportRunBase.__annotations__)
    assert _AI_RUN_ENERGY_KEYS == tuple(AiExportRunEnergy.__annotations__)
    assert _AI_STAT_METRIC_KEYS == tuple(AiExportMetricStatistics.__annotations__)
    assert set(_AI_GROWBOX_KEYS) < set(ExportGrowbox.__annotations__)
    assert set(_AI_RUN_BASE_KEYS) < set(ExportRun.__annotations__)
    assert set(_AI_RUN_ENERGY_KEYS) < set(ExportRun.__annotations__)
    assert set(_AI_STAT_METRIC_KEYS) < set(ExportMetricStatistics.__annotations__)
    assert not (set(_AI_RUN_BASE_KEYS) & set(_AI_RUN_ENERGY_KEYS))
    # Sensitive or local-only fields must never enter AI allowlists.
    assert "entry_id" not in _AI_GROWBOX_KEYS
    for forbidden in (
        "electricity_price_per_kwh",
        "export_path",
        "notes",
        "journal",
        "snapshots",
        "timelapse_paths",
        "role_energy_kwh",
    ):
        assert forbidden not in _AI_RUN_BASE_KEYS
        assert forbidden not in _AI_RUN_ENERGY_KEYS
    for forbidden_stat in ("entity_id", "hourly", "day_night_daily"):
        assert forbidden_stat not in _AI_STAT_METRIC_KEYS


def test_export_schema_module_invariants_and_all_exports() -> None:
    """``runs/export_schema.py`` stays HA-free, omits future annotations, and exports all types."""
    tree = ast.parse(
        SCHEMA_SOURCE_PATH.read_text(encoding="utf-8"),
        filename=str(SCHEMA_SOURCE_PATH),
    )
    defined_types: list[str] = []
    for stmt in tree.body:
        if isinstance(stmt, ast.Import):
            raise AssertionError(f"Unexpected bare import in export_schema.py: {ast.dump(stmt)}")
        if isinstance(stmt, ast.ImportFrom):
            assert stmt.module == "typing", (
                f"export_schema.py must only import from stdlib typing, found {stmt.module!r}"
            )
            imported = {alias.name for alias in stmt.names}
            assert "Any" not in imported, "export_schema.py must not use Any"
        elif isinstance(stmt, ast.TypeAlias) and isinstance(stmt.name, ast.Name):
            defined_types.append(stmt.name.id)
        elif isinstance(stmt, ast.ClassDef):
            defined_types.append(stmt.name)
        elif isinstance(stmt, ast.Assign):
            for target in stmt.targets:
                if isinstance(target, ast.Name) and target.id != "__all__":
                    defined_types.append(target.id)

    assert export_schema_mod.__all__ == sorted(defined_types)

    # Without ``from __future__ import annotations``, TypedDict.__optional_keys__ resolves
    # NotRequired[...] accurately at runtime.
    assert ExportPayload.__optional_keys__ == frozenset(
        {
            "$schema",
            "statistics_source",
            "statistics_resolution",
            "statistics_warning",
            "setup_advisor",
        }
    )
    assert {
        "active_phase",
        "expected_harvest_day",
        "role_energy_kwh",
        "timelapse_paths",
    } == ExportRun.__optional_keys__
    assert {
        "tags",
        "body",
        "starred",
        "media",
        "ai_metadata",
        "trichome_reading",
        "snapshot_paths",
    } == ExportJournalEntry.__optional_keys__
    assert {
        "coverage_pct",
        "hourly",
        "day_night_daily",
        "day_night_summary",
    } == ExportMetricStatistics.__optional_keys__
    assert ExportSetupAdvisor.__optional_keys__ == frozenset({"active_phase"})
    assert AiExportPayload.__required_keys__ == frozenset({"exported_at", "growbox", "runs"})
    assert AiExportPayload.__optional_keys__ == frozenset()


async def test_real_exports_validate_against_schema_and_key_snapshot(
    hass: HomeAssistant,
    tmp_path: Path,
    snapshot: SnapshotAssertion,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Validate active, archived, multi-run, post-harvest merge, empty-stats, and ZIP exports."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    hass.config.config_dir = str(tmp_path)
    schema = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    entry = await create_tent(hass, "Schema Tent")
    coord = entry.runtime_data.coordinator

    # Seed active run with phase history, snapshot, journal entry, and unmet demand for advisor.
    coord.stored_state.counters = dc_replace(
        coord.stored_state.counters,
        run_started_at=now - timedelta(days=35),
        phase_started_at=now - timedelta(days=14),
        energy=EnergyCounters(
            energy_kwh_current_run=62.5,
            phase_energy_kwh=40.0,
            role_energy_kwh=(("exhaust_fan", 14.5), ("grow_light", 48.0)),
        ),
        unmet_demand=UnmetDemandCounters(observed_hours=96.0, unmet_dehumidify_hours=24.0),
    )
    coord.stored_state.current_run_phase_history = [
        PhaseRecord(
            phase=GrowthPhase.EARLY_VEG.value,
            started_at=now - timedelta(days=35),
            ended_at=now - timedelta(days=14),
            duration_days=21,
            energy_kwh=22.5,
        ),
        PhaseRecord(
            phase=GrowthPhase.EARLY_FLOWER.value,
            started_at=now - timedelta(days=14),
        ),
    ]
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="j001",
            timestamp_utc=now - timedelta(hours=6),
            run_day=35,
            phase=GrowthPhase.EARLY_FLOWER.value,
            phase_day=14,
            tags=("training",),
            text="Light canopy tucking",
            canopy_temp_c=24.5,
            canopy_rh_pct=52.0,
            leaf_vpd_kpa=1.22,
            media=(
                JournalMedia(
                    file_path="snapshots/schema_tent/run_001/day034.jpg",
                    captured_at=now - timedelta(days=1),
                    slot_key="2026-07-09_noon",
                ),
            ),
        )
    ]

    # 1) Active run with mocked Recorder Long-Term Statistics + Setup Advisor.
    fake_rec = MagicMock()
    fake_rec.async_add_executor_job = AsyncMock(
        return_value={
            "sensor.schema_tent_canopy_temperature": [
                {
                    "start": (now - timedelta(days=2)).timestamp(),
                    "min": 21.5,
                    "mean": 24.1,
                    "max": 26.0,
                },
                {
                    "start": (now - timedelta(days=1)).timestamp(),
                    "min": 21.8,
                    "mean": 24.4,
                    "max": 25.9,
                },
            ]
        }
    )
    with patch("homeassistant.components.recorder.get_instance", return_value=fake_rec):
        active_payload = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            include_timelapse=False,
            now_utc=now,
        )
    assert active_payload["$schema"] == export_schema_url(EXPORT_SCHEMA_VERSION)
    assert active_payload["statistics_available"] is True
    _validate_against_schema(active_payload, schema, root=schema)
    _assert_payload_matches_typeddicts(active_payload)

    # Also verify AI export view strips $schema and local/private keys on a real ExportPayload.
    ai_view = build_ai_export_view(
        active_payload,
        include_energy=False,
        include_lung_room=False,
        include_irrigation=False,
    )
    assert "$schema" not in ai_view
    assert "setup_advisor" not in ai_view
    assert "journal" not in ai_view["runs"][0]

    # 2) Empty statistics + include_setup_advisor=False.
    bare_payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=now,
    )
    assert "setup_advisor" not in bare_payload
    assert bare_payload["statistics_available"] is False
    assert bare_payload["runs"][0]["statistics"] == {}
    _validate_against_schema(bare_payload, schema, root=schema)
    _assert_payload_matches_typeddicts(bare_payload)

    # 3) Post-harvest merge (finish_run -> DRYING, add drying media, export(all)).
    await coord.async_finish_run(
        next_phase=GrowthPhase.DRYING,
        notes="Harvested at peak cloudiness",
        save_export=False,
    )
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="j_dry",
            timestamp_utc=now + timedelta(days=2),
            run_day=2,
            phase=GrowthPhase.DRYING.value,
            phase_day=2,
            tags=("note",),
            text="Drying room holding 60/60",
            media=(
                JournalMedia(
                    file_path="snapshots/schema_tent/run_001/dry002.jpg",
                    captured_at=now + timedelta(days=2),
                ),
            ),
        )
    ]
    merged_payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_ALL,
        include_statistics=False,
        include_timelapse=False,
        now_utc=now + timedelta(days=3),
    )
    assert len(merged_payload["runs"]) == 1
    assert merged_payload["runs"][0]["status"] == "completed"
    assert len(merged_payload["runs"][0]["snapshots"]) == 2
    assert len(merged_payload["runs"][0]["journal"]) == 2
    _validate_against_schema(merged_payload, schema, root=schema)
    _assert_payload_matches_typeddicts(merged_payload)

    # 4) Archived completed run (`latest`) + multi-run (`all` after start_new_run).
    freezer.move_to(now + timedelta(days=8))
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)

    archived_payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_LATEST,
        include_statistics=False,
        include_timelapse=False,
        now_utc=now + timedelta(days=9),
    )
    assert archived_payload["runs"][0]["status"] == "completed"
    assert "active_phase" not in archived_payload["runs"][0]
    _validate_against_schema(archived_payload, schema, root=schema)
    _assert_payload_matches_typeddicts(archived_payload)

    multi_payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_ALL,
        include_statistics=False,
        include_timelapse=False,
        now_utc=now + timedelta(days=9),
    )
    assert [r["status"] for r in multi_payload["runs"]] == ["completed", "active"]
    _validate_against_schema(multi_payload, schema, root=schema)
    _assert_payload_matches_typeddicts(multi_payload)

    # 5) ZIP bundle report.json matches the schema identically.
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    (export_dir / SNAPSHOTS_SUBDIR_NAME).mkdir(parents=True, exist_ok=True)
    zip_path, _size = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="Schema Tent",
        payload=active_payload,
        file_entries=[],
    )
    try:
        with zipfile.ZipFile(zip_path) as zf:
            report_json = json.loads(zf.read("report.json").decode("utf-8"))
        _validate_against_schema(report_json, schema, root=schema)
    finally:
        zip_path.unlink(missing_ok=True)

    # Pin the canonical v1 export key-set shape via Syrupy snapshot.
    first_stat = next(iter(active_payload["runs"][0]["statistics"].values()))
    key_shape = {
        "top_level": sorted(active_payload.keys()),
        "growbox": sorted(active_payload["growbox"].keys()),
        "active_run": sorted(active_payload["runs"][0].keys()),
        "completed_run": sorted(archived_payload["runs"][0].keys()),
        "phase": sorted(active_payload["runs"][0]["phase_history"][0].keys()),
        "snapshot": sorted(active_payload["runs"][0]["snapshots"][0].keys()),
        "journal_entry": sorted(active_payload["runs"][0]["journal"][0].keys()),
        "statistic_metric": sorted(first_stat.keys()),
        "statistic_daily_row": sorted(first_stat["daily"][0].keys()),
        "setup_advisor": sorted(active_payload["setup_advisor"].keys()),
        "setup_capability": sorted(active_payload["setup_advisor"]["capabilities"][0].keys()),
        "setup_recommendation": sorted(
            active_payload["setup_advisor"]["recommendations"][0].keys()
        ),
    }
    assert key_shape == snapshot

    # Sanity-check negative validation so the validator actually rejects contract violations.
    bad_payload: dict[str, Any] = {**active_payload, "schema_version": 2}
    with pytest.raises(AssertionError, match="expected const 1"):
        _validate_against_schema(bad_payload, schema, root=schema)


async def test_upload_media_excluded_from_export_timelapse_and_zip_multi_cam_split(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Uploaded photos carry source='upload', never enter export timelapses, and never trigger
    multi-camera ZIP folder splitting on single-camera runs.
    """
    from custom_components.kraut_control.frontend.export_zip_view import _build_media_archive_plan
    from custom_components.kraut_control.runs.snapshots import group_snapshot_paths_by_camera

    hass.config.config_dir = str(tmp_path)
    schema = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    entry = await create_tent(hass, "Upload Export Tent")
    coord = entry.runtime_data.coordinator
    now = datetime(2026, 8, 5, 12, 0, tzinfo=UTC)

    cam_1 = "snapshots/upload_export_tent/run_001/cam1.jpg"
    cam_2 = "snapshots/upload_export_tent/run_001/cam2.jpg"
    up_1 = "snapshots/upload_export_tent/run_001/closeup_upload.jpg"
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="e-cam1",
            timestamp_utc=now - timedelta(hours=2),
            run_day=5,
            phase=GrowthPhase.EARLY_VEG.value,
            phase_day=5,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=cam_1,
                    captured_at=now - timedelta(hours=2),
                    source="camera",
                    camera_id="camera.tent_top",
                    camera_label="Top",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="e-cam2",
            timestamp_utc=now - timedelta(hours=1),
            run_day=5,
            phase=GrowthPhase.EARLY_VEG.value,
            phase_day=5,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=cam_2,
                    captured_at=now - timedelta(hours=1),
                    source="camera",
                    camera_id="camera.tent_top",
                    camera_label="Top",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="e-upload",
            timestamp_utc=now,
            run_day=5,
            phase=GrowthPhase.EARLY_VEG.value,
            phase_day=5,
            tags=("note",),
            text="Close-up leaf inspection",
            media=(
                JournalMedia(
                    file_path=up_1,
                    captured_at=now,
                    source="upload",
                    camera_id=None,
                    # Even if exclude_from_timelapse were False, source="upload" must never enter GIFs.
                    exclude_from_timelapse=False,
                ),
            ),
        ),
    ]

    payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        now_utc=now,
    )
    _validate_against_schema(payload, schema, root=schema)
    _assert_payload_matches_typeddicts(payload)

    snaps = payload["runs"][0]["snapshots"]
    by_path = {s["file_path"]: s for s in snaps}
    assert by_path[cam_1]["source"] == "camera"
    assert by_path[cam_2]["source"] == "camera"
    assert by_path[up_1]["source"] == "upload"

    # Timelapse grouping must only contain camera frames, never the uploaded close-up.
    groups = group_snapshot_paths_by_camera(snaps)
    assert len(groups) == 1
    assert groups[0][2] == [cam_1, cam_2]

    # Single-camera ZIP archive plan must NOT split into photos/camera_tent_top/ + photos/primary/.
    entries = _build_media_archive_plan(
        growbox_name="Upload Export Tent",
        runs=payload["runs"],
        allowed_paths={cam_1, cam_2, up_1},
        include_timelapse=False,
    )
    assert dict(entries) == {
        cam_1: "photos/cam1.jpg",
        cam_2: "photos/cam2.jpg",
        up_1: "photos/closeup_upload.jpg",
    }


def test_markdown_code_span_backtick_escaping() -> None:
    """Verify CommonMark inline-code escaping for custom journal tags containing backticks."""
    from custom_components.kraut_control.runs.export import format_export_markdown
    from custom_components.kraut_control.runs.export.markdown import _md_code

    assert _md_code("watering_feeding") == "`watering_feeding`"
    assert _md_code("a`b") == "``a`b``"
    assert _md_code("`quoted`") == "`` `quoted` ``"
    assert _md_code("x``y") == "```x``y```"
    assert _md_code("`") == "`` ` ``"

    payload: dict[str, Any] = {
        "schema_version": "1.0",
        "exported_at": "2026-06-15T12:00:00+00:00",
        "integration_version": "1.0.0",
        "growbox": {
            "entry_id": "e1",
            "name": "Backtick Tent",
            "genetics_type": "photoperiod",
            "active_phase": "early_veg",
            "operating_mode": "autopilot",
        },
        "runs": [
            {
                "run_id": "run-001",
                "run_number": 1,
                "display_name": "Run #1",
                "status": "active",
                "started_at": "2026-06-01T00:00:00+00:00",
                "finished_at": None,
                "total_days": 15,
                "flower_days": 0,
                "total_energy_kwh": 5.0,
                "journal": [
                    {
                        "entry_id": "j1",
                        "timestamp_utc": "2026-06-15T10:00:00+00:00",
                        "run_day": 15,
                        "phase": "early_veg",
                        "phase_day": 15,
                        "tags": ["note", "a`b", "`edge`"],
                        "text": "Checked canopy",
                    }
                ],
                "snapshots": [],
            }
        ],
    }
    md = format_export_markdown([payload])
    assert "`note`, ``a`b``, `` `edge` ``" in md


def test_markdown_coverage_pct_rejects_non_finite_and_bool() -> None:
    """Non-finite (NaN/Inf) or boolean coverage_pct values render as an em-dash in Markdown."""
    from custom_components.kraut_control.runs.export.markdown import _append_run_phases_and_stats

    lines: list[str] = []
    run: dict[str, Any] = {
        "statistics": {
            "temp_ok": {"coverage_pct": 98.5, "unit": "°C", "samples": 10},
            "temp_nan": {"coverage_pct": float("nan"), "unit": "°C", "samples": 1},
            "temp_inf": {"coverage_pct": float("inf"), "unit": "°C", "samples": 1},
            "temp_ninf": {"coverage_pct": float("-inf"), "unit": "°C", "samples": 1},
            "temp_bool": {"coverage_pct": True, "unit": "°C", "samples": 1},
        }
    }
    _append_run_phases_and_stats(lines, run)
    rendered = "\n".join(lines)
    assert "| `temp_ok` | — | — | — | — | 98.5% | °C | 10 |" in rendered
    for bad_metric in ("temp_nan", "temp_inf", "temp_ninf", "temp_bool"):
        assert f"| `{bad_metric}` | — | — | — | — | — | °C | 1 |" in rendered


async def test_rich_optional_export_fields_and_ai_view_match_schema_and_typeddicts(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Validate optional journal/run fields (AI metadata, trichomes, harvest day) & AiExportPayload."""
    hass.config.config_dir = str(tmp_path)
    schema = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    entry = await create_tent(hass, "Rich Schema Tent")
    coord = entry.runtime_data.coordinator
    now = datetime(2026, 8, 12, 12, 0, tzinfo=UTC)

    coord.stored_state.current_run_metadata = RunMetadata(
        run_name="Summer Harvest",
        cultivar="Northern Kraut",
        breeder="Test Breeder",
        genetics_type="photoperiod",
        plant_count=4,
        substrate_note="Living soil",
        dry_yield_grams=180.5,
        expected_harvest_day=63,
    )
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="j-ai-trich",
            timestamp_utc=now - timedelta(hours=1),
            run_day=58,
            phase=GrowthPhase.LATE_FLOWER.value,
            phase_day=30,
            tags=("ai_check", "trichome_check"),
            text="AI check + trichome inspection",
            body="Detailed multi-line AI analysis summary.",
            starred=True,
            media=(
                JournalMedia(
                    file_path="snapshots/rich_schema_tent/run_001/macro.jpg",
                    captured_at=now - timedelta(hours=1),
                    source="upload",
                    camera_id=None,
                    camera_label=None,
                    slot_key="journal_upload",
                    exclude_from_timelapse=True,
                ),
            ),
            ai_metadata=AiJournalMetadata(
                source="ai",
                ai_task_entity="ai_task.grow_advisor",
                language="en",
                focus="ripeness",
                included_sections=("live_climate", "statistics"),
                camera_attached=True,
                user_photos_attached=1,
                turn_count=2,
            ),
            trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=75, amber_pct=15),
            canopy_temp_c=23.2,
            canopy_rh_pct=48.0,
            leaf_vpd_kpa=1.31,
        )
    ]

    payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        now_utc=now,
    )
    payload["runs"][0]["timelapse_paths"] = {
        "primary": "snapshots/rich_schema_tent/run_001/timelapse.gif"
    }

    _validate_against_schema(payload, schema, root=schema)
    _assert_payload_matches_typeddicts(payload)

    ai_view = build_ai_export_view(
        payload,
        include_energy=True,
        include_lung_room=False,
        include_irrigation=False,
    )
    assert_matches_typeddict(ai_view, AiExportPayload, label="ai_export_payload")
    assert "timelapse_paths" not in ai_view["runs"][0]
    assert "expected_harvest_day" not in ai_view["runs"][0]

    # Verify JSON Schema maximum bounds are enforced by the validator as well.
    bad_trichome = json.loads(json.dumps(payload))
    bad_trichome["runs"][0]["journal"][0]["trichome_reading"]["amber_pct"] = 105
    with pytest.raises(AssertionError, match="> maximum 100"):
        _validate_against_schema(bad_trichome, schema, root=schema)
