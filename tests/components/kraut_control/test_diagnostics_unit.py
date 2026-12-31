"""Dedicated unit tests for KrautControl redacted config-entry diagnostics."""

from __future__ import annotations

import dataclasses
import json
import math
import os
from collections import namedtuple
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta, timezone
from enum import Enum
from pathlib import Path, PurePosixPath, PureWindowsPath
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import patch

import pytest
from homeassistant.components.diagnostics import REDACTED
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from custom_components.kraut_control import diagnostics
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_NAME,
    CONF_BREEDER,
    CONF_CONTAINER_NAME,
    CONF_CULTIVAR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_RECIPE_NAME,
    CONF_ROOM_NAME,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SOURCE_MOTHER_ENTRY_ID,
    CONF_SOURCE_MOTHER_LABEL,
    CONF_SOURCE_MOTHER_RUN_ID,
    CONF_SUBSTRATE_NOTE,
    CONF_ZONE_NAME,
    EXPORT_DIR_NAME,
    EXPORT_STORAGE_WARNING_BYTES,
    SNAPSHOTS_SUBDIR_NAME,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
)
from custom_components.kraut_control.diagnostics import (
    TO_REDACT,
    _convert,
    async_get_config_entry_diagnostics,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerStatus,
    FireShutdownLatch,
    GeneticsType,
    GrowthPhase,
    HeatWaveAdvisory,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LungRoomArbitrationResult,
    LungRoomStatus,
    OperatingMode,
    OutdoorWeatherForecast,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    TickResult,
    TickSnapshot,
    WeatherForecastDay,
    ZoneEnvironment,
    ZoneKind,
    resolve_effective_targets,
)
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)
from custom_components.kraut_control.persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
)

from ._helpers import make_growbox_entry

_Point = namedtuple("_Point", ["x", "y"])


class _PlainKeyEnum(Enum):
    """Plain non-StrEnum enum used to verify Enum value extraction."""

    NOTES = "notes"
    PAIR = ("a", date(2026, 6, 15))
    NON_FINITE = float("nan")


class _CustomMapping(Mapping[Any, Any]):
    """Minimal read-only Mapping implementation outside ``dict``."""

    def __init__(self, items: dict[Any, Any]) -> None:
        self._items = items

    def __getitem__(self, key: Any) -> Any:
        return self._items[key]

    def __iter__(self) -> Iterator[Any]:
        return iter(self._items)

    def __len__(self) -> int:
        return len(self._items)


@dataclass(frozen=True, slots=True)
class _ProxyCarrier:
    """Dataclass holding a MappingProxyType that breaks ``dataclasses.asdict``."""

    meta: Mapping[Any, Any]
    captured_on: date
    raw_blob: bytes


@dataclass
class _CyclicNode:
    """Mutable dataclass used to verify reference-cycle termination."""

    label: str
    child: _CyclicNode | None = None


class _OpaqueObject:
    """Arbitrary non-JSON object whose repr must never leak or crash serialization."""

    def __repr__(self) -> str:
        return "SECRET_REPR_VALUE"


def _sample_zone_runtime(zone_id: str, name: str) -> IrrigationZoneRuntime:
    """Build a minimal deterministic ``IrrigationZoneRuntime`` dataclass."""
    cfg = IrrigationZoneConfig(zone_id=zone_id, name=name, actuator_id=f"valve.{zone_id}")
    telemetry = IrrigationZoneTelemetry(soil_moisture_vwc_pct=48.5)
    result = IrrigationZoneResult(
        zone_id=zone_id,
        status=IrrigationZoneStatus.IDLE,
        command=ActuatorCommand(
            actuator_id=f"valve.{zone_id}",
            role=ActuatorRole.IRRIGATION_VALVE,
            turn_on=False,
            reason_key="idle",
        ),
        state=IrrigationZonePersistentState(),
        target_vwc_band=RangeBand(low=35.0, high=62.0),
    )
    return IrrigationZoneRuntime(config=cfg, telemetry=telemetry, result=result)


def _sample_coordinator_data(
    *,
    with_room_arbitration: bool = True,
    irrigation_zones: dict[str, IrrigationZoneRuntime] | None = None,
) -> GrowboxCoordinatorData:
    """Build a realistic ``GrowboxCoordinatorData`` containing ``MappingProxyType`` fields."""
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        carbon_filter_installed=True,
    )
    snapshot = TickSnapshot(
        now_utc=now_utc,
        local_time=time(14, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=24.5,
            relative_humidity_pct=52.0,
        ),
    )
    result = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(last_tick_utc=now_utc),
    )
    room_arb = (
        LungRoomArbitrationResult(
            all_standby=False,
            winning_growbox_id="entry_1",
            winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            effective_max_room_rh_pct=62.0,
            window_open_paused=False,
            transient_ventilation_throttled=False,
            commands=(),
            status=LungRoomStatus.IDLE,
        )
        if with_room_arbitration
        else None
    )
    return GrowboxCoordinatorData(
        snapshot=snapshot,
        result=result,
        room_arbitration=room_arb,
        irrigation_zones=irrigation_zones or {},
        sensor_degraded=False,
        in_startup_grace=False,
        room_manual_holds=MappingProxyType({"fan.room": now_utc + timedelta(minutes=10)}),
        room_exclusions=MappingProxyType({"dehumidifier.room": None}),
    )


def _make_runtime_data(
    *,
    data: GrowboxCoordinatorData | None,
    state: StoredGrowboxState | None = None,
    is_unloading: bool = False,
) -> KrautControlRuntimeData:
    """Build a typed ``KrautControlRuntimeData`` backed by a lightweight coordinator stub."""
    coordinator_stub = SimpleNamespace(data=data, is_unloading=is_unloading)
    return KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=state if state is not None else StoredGrowboxState(),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, coordinator_stub),
    )


def _fake_hass() -> HomeAssistant:
    return cast(HomeAssistant, SimpleNamespace(data={}))


def test_module_exports_and_to_redact_immutability() -> None:
    """Verify explicit sorted ``__all__`` and immutable ``TO_REDACT`` contract."""
    assert diagnostics.__all__ == [
        "TO_REDACT",
        "async_get_config_entry_diagnostics",
        "scrub_sensitive_text",
    ]
    assert isinstance(TO_REDACT, frozenset)
    expected_keys = {
        CONF_BINDING_NAME,
        CONF_BREEDER,
        CONF_CONTAINER_NAME,
        CONF_CULTIVAR,
        CONF_NAME,
        CONF_OUTDOOR_HUMIDITY_SENSOR,
        CONF_OUTDOOR_WEATHER_ENTITY,
        CONF_RECIPE_NAME,
        CONF_ROOM_NAME,
        CONF_RUN_NAME,
        CONF_RUN_NOTES,
        CONF_SOURCE_MOTHER_ENTRY_ID,
        CONF_SOURCE_MOTHER_LABEL,
        CONF_SOURCE_MOTHER_RUN_ID,
        CONF_SUBSTRATE_NOTE,
        CONF_ZONE_NAME,
        "access_token",
        "api_key",
        "authorization",
        "body",
        "camera_label",
        "content",
        "export_path",
        "file_path",
        "focus",
        "label",
        "latitude",
        "longitude",
        "password",
        "room_key",
        "secret",
        "snapshot_paths",
        "source_entity_id",
        "tags",
        "text",
        "timelapse_paths",
        "title",
        "token",
    }
    assert expected_keys == TO_REDACT
    assert "camera_stream_url" not in TO_REDACT


def test_json_safe_scalars_temporals_paths_bytes_enums_and_fallbacks() -> None:
    """Verify scalar normalization, non-finite/negative-zero floats, paths, bytes, and fallbacks."""
    tz_plus2 = timezone(timedelta(hours=2))
    converted = _convert(
        {
            "none": None,
            "bool_true": True,
            "bool_false": False,
            "int": 42,
            "str": "ok",
            "float_ok": 12.5,
            "neg_zero": -0.0,
            "nan": float("nan"),
            "pos_inf": float("inf"),
            "neg_inf": float("-inf"),
            "str_enum": OperatingMode.AUTOPILOT,
            "int_enum": PriorityTier.P1_CROP_AND_MOLD_GUARD,
            "plain_enum_nested": _PlainKeyEnum.PAIR,
            "plain_enum_nan": _PlainKeyEnum.NON_FINITE,
            "date": date(2026, 6, 15),
            "datetime": datetime(2026, 6, 15, 14, 30, 5, tzinfo=tz_plus2),
            "time": time(6, 15, 30),
            "path": Path("/tmp/export.md"),
            "posix_path": PurePosixPath("runs/run-001.json"),
            "windows_path": PureWindowsPath("C:\\grow\\report.md"),
            "bytes": b"\xff\xd8\xff\xe0jpeg",
            "bytearray": bytearray(b"abc"),
            "dataclass_type": RangeBand,
            "opaque": _OpaqueObject(),
        },
        set(),
    )

    assert converted["none"] is None
    assert converted["bool_true"] is True
    assert converted["bool_false"] is False
    assert type(converted["int"]) is int and converted["int"] == 42
    assert converted["str"] == "ok"
    assert converted["float_ok"] == 12.5
    assert converted["neg_zero"] == 0.0
    assert math.copysign(1.0, converted["neg_zero"]) == 1.0
    assert converted["nan"] is None
    assert converted["pos_inf"] is None
    assert converted["neg_inf"] is None
    assert type(converted["str_enum"]) is str and converted["str_enum"] == "autopilot"
    assert type(converted["int_enum"]) is int and converted["int_enum"] == 1
    assert converted["plain_enum_nested"] == ["a", "2026-06-15"]
    assert converted["plain_enum_nan"] is None
    assert converted["date"] == "2026-06-15"
    assert converted["datetime"] == "2026-06-15T14:30:05+02:00"
    assert converted["time"] == "06:15:30"
    assert converted["path"] == str(Path("/tmp/export.md"))
    assert converted["posix_path"] == "runs/run-001.json"
    assert converted["windows_path"] == str(PureWindowsPath("C:\\grow\\report.md"))
    assert converted["bytes"] == "<bytes:8>"
    assert converted["bytearray"] == "<bytes:3>"
    assert converted["dataclass_type"] == "<type>"
    assert converted["opaque"] == "<_OpaqueObject>"
    assert "SECRET_REPR_VALUE" not in json.dumps(converted, allow_nan=False)


def test_json_safe_handles_dataclass_with_mapping_proxy_and_containers() -> None:
    """Dataclasses with MappingProxyType serialize cleanly without ``dataclasses.asdict``."""
    carrier = _ProxyCarrier(
        meta=MappingProxyType(
            {
                _PlainKeyEnum.NOTES: "private",
                PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD: _CustomMapping(
                    {
                        "tuple_items": (1, _Point(2, 3)),
                        "list_items": [-0.0, float("inf")],
                        "mixed_set": {None, True, "1", 2.5},
                        "frozen_set": frozenset({RangeBand(3.0, 4.0), RangeBand(1.0, 2.0)}),
                    }
                ),
            }
        ),
        captured_on=date(2026, 6, 15),
        raw_blob=b"0123456789",
    )

    # Confirm stdlib dataclasses.asdict() fails on MappingProxyType due to copy.deepcopy().
    with pytest.raises(TypeError, match="mappingproxy"):
        dataclasses.asdict(carrier)

    safe = _convert(carrier, set())
    assert safe == {
        "meta": {
            "notes": "private",
            "2": {
                "tuple_items": [1, [2, 3]],
                "list_items": [0.0, None],
                "mixed_set": [None, True, 2.5, "1"],
                "frozen_set": [
                    {"low": 1.0, "high": 2.0},
                    {"low": 3.0, "high": 4.0},
                ],
            },
        },
        "captured_on": "2026-06-15",
        "raw_blob": "<bytes:10>",
    }
    json.dumps(safe, allow_nan=False)

    # Verify real GrowboxCoordinatorData (which embeds MappingProxyType fields) also converts.
    coord_data = _sample_coordinator_data()
    with pytest.raises(TypeError, match="mappingproxy"):
        dataclasses.asdict(coord_data)
    coord_safe = _convert(coord_data, set())
    assert coord_safe["room_manual_holds"] == {"fan.room": "2026-06-15T12:10:00+00:00"}
    assert coord_safe["room_exclusions"] == {"dehumidifier.room": None}
    json.dumps(coord_safe, allow_nan=False)


def test_json_safe_handles_shared_dag_references_and_breaks_true_cycles() -> None:
    """Shared non-cyclic references serialize fully while true cycles yield ``<cycle>``."""
    shared = {"val": 1}
    dag = {"first": shared, "second": shared}
    assert _convert(dag, set()) == {"first": {"val": 1}, "second": {"val": 1}}

    cyclic_list: list[Any] = [1]
    cyclic_list.append(cyclic_list)
    assert _convert(cyclic_list, set()) == [1, "<cycle>"]

    cyclic_dict: dict[str, Any] = {"ok": True}
    cyclic_dict["self"] = cyclic_dict
    assert _convert(cyclic_dict, set()) == {"ok": True, "self": "<cycle>"}

    node = _CyclicNode(label="root")
    node.child = node
    assert _convert(node, set()) == {"label": "root", "child": "<cycle>"}


@pytest.mark.parametrize(
    "state",
    [
        ConfigEntryState.NOT_LOADED,
        ConfigEntryState.SETUP_IN_PROGRESS,
        ConfigEntryState.SETUP_RETRY,
        ConfigEntryState.SETUP_ERROR,
        ConfigEntryState.FAILED_UNLOAD,
    ],
)
async def test_diagnostics_omits_runtime_when_entry_not_loaded(
    state: ConfigEntryState,
) -> None:
    """Entries outside ``ConfigEntryState.LOADED`` never touch or emit ``runtime``."""
    entry = make_growbox_entry(
        name="Unloaded Tent",
        options={
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.home_town",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh",
        },
    )
    entry.mock_state(_fake_hass(), state)
    entry.runtime_data = _make_runtime_data(data=_sample_coordinator_data())

    diag = await async_get_config_entry_diagnostics(
        _fake_hass(),
        cast(KrautControlConfigEntry, entry),
    )

    assert "runtime" not in diag
    assert diag["entry"]["title"] == REDACTED
    assert diag["entry"]["options"][CONF_OUTDOOR_WEATHER_ENTITY] == REDACTED
    assert diag["entry"]["options"][CONF_OUTDOOR_HUMIDITY_SENSOR] == REDACTED
    json.dumps(diag, allow_nan=False)


async def test_diagnostics_loaded_entry_missing_invalid_unloading_or_none_data() -> None:
    """Loaded entries with missing, invalid, unloading, or None coordinator data never crash."""
    hass = _fake_hass()

    # 1) Loaded entry with unset runtime_data attribute
    entry_unset = make_growbox_entry(name="Unset Runtime")
    entry_unset.mock_state(hass, ConfigEntryState.LOADED)
    assert not hasattr(entry_unset, "runtime_data")
    diag_unset = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, entry_unset)
    )
    assert "runtime" not in diag_unset

    # 2) Loaded entry with wrong-typed runtime_data sentinel
    entry_bad_type = make_growbox_entry(name="Bad Runtime")
    entry_bad_type.mock_state(hass, ConfigEntryState.LOADED)
    entry_bad_type.runtime_data = cast(Any, object())
    diag_bad = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, entry_bad_type)
    )
    assert "runtime" not in diag_bad

    # 3) Loaded entry whose coordinator is unloading
    entry_unloading = make_growbox_entry(name="Unloading Tent")
    entry_unloading.mock_state(hass, ConfigEntryState.LOADED)
    entry_unloading.runtime_data = _make_runtime_data(
        data=_sample_coordinator_data(),
        is_unloading=True,
    )
    diag_unloading = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, entry_unloading)
    )
    assert "runtime" not in diag_unloading

    # 4) Loaded entry whose coordinator has not completed its first refresh (data is None)
    entry_none_data = make_growbox_entry(name="None Data Tent")
    entry_none_data.mock_state(hass, ConfigEntryState.LOADED)
    entry_none_data.runtime_data = _make_runtime_data(data=None)
    diag_none = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, entry_none_data)
    )
    assert "runtime" not in diag_none


async def test_diagnostics_redacts_nested_tuples_paths_enum_keys_and_runtime_payload() -> None:
    """Full diagnostics normalizes nested structures, preserves subentry order, and redacts PII."""
    hass = _fake_hass()
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    entry = make_growbox_entry(
        name="Full Diag Tent",
        options={
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.my_street",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.my_yard_rh",
            "latitude": 0.0,
            "longitude": 13.405,
            "empty_note_value": "",
            "notes": "",
            "nested_tuple": (
                {
                    "file_path": Path("/config/snapshots/private.jpg"),
                    "body": b"raw secret bytes",
                    _PlainKeyEnum.NOTES: "tuple secret note",
                    "safe_metric": -0.0,
                    "bad_metric": float("nan"),
                },
            ),
        },
        subentries_data=[
            {
                "subentry_id": "sub_lung",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Cellar",
                "unique_id": "lr_cellar",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Cellar",
                        "nested_meta": ({"notes": "subentry secret"},),
                    }
                ),
            },
            {
                "subentry_id": "sub_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "irr_bed1",
                "data": MappingProxyType({CONF_ZONE_NAME: "Bed 1"}),
            },
            {
                "subentry_id": "sub_jar",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "jar_1",
                "data": MappingProxyType({"container_name": "Jar 1"}),
            },
        ],
    )
    entry.mock_state(hass, ConfigEntryState.LOADED)

    stored_state = StoredGrowboxState(
        current_run_metadata=RunMetadata(
            run_name="Private Summer Run",
            cultivar="Secret Strain",
            breeder="Secret Breeder",
            substrate_note="Organic living soil mix",
        ),
        current_run_journal=[
            RunJournalEntry(
                entry_id="j1",
                timestamp_utc=now_utc,
                run_day=12,
                phase="early_flower",
                phase_day=4,
                tags=("note", "private-tag"),
                title="Short private note",
                content="Long private diary body",
                ai_metadata=AiJournalMetadata(
                    ai_task_entity="ai_task.advisor",
                    language="en",
                    focus="Private grower question",
                ),
                media=(
                    JournalMedia(
                        file_path="snapshots/tent/run-001/img.jpg",
                        captured_at=now_utc,
                    ),
                ),
            )
        ],
        run_history=[
            LastRunSummary(
                finished_at=now_utc,
                total_days=70,
                flower_days=45,
                total_energy_kwh=120.0,
                metadata=RunMetadata(run_name="Old Private Run", cultivar=None),
                notes="Archived harvest note",
                export_path="/config/kraut_control_exports/run-001.md",
                timelapse_paths=(("camera.main", "snapshots/tent/run-001/tl.gif"),),
            )
        ],
    )
    # Insert irrigation zones out of order to verify deterministic key sorting in runtime output.
    coord_data = _sample_coordinator_data(
        with_room_arbitration=True,
        irrigation_zones={
            "zone_b": _sample_zone_runtime("zone_b", "Pot B"),
            "zone_a": _sample_zone_runtime("zone_a", "Pot A"),
        },
    )
    entry.runtime_data = _make_runtime_data(data=coord_data, state=stored_state)

    diag = await async_get_config_entry_diagnostics(hass, cast(KrautControlConfigEntry, entry))

    # Strict RFC 8259 JSON serialization succeeds with no NaN/Inf/unserializable objects.
    serialized = json.dumps(diag, allow_nan=False)
    for leaked in (
        "my_street",
        "my_yard_rh",
        "13.405",
        "private.jpg",
        "raw secret bytes",
        "tuple secret note",
        "subentry secret",
        "Private Summer Run",
        "Secret Strain",
        "Secret Breeder",
        "Organic living soil mix",
        "Short private note",
        "Long private diary body",
        "private-tag",
        "Private grower question",
        "snapshots/tent/run-001/img.jpg",
        "Old Private Run",
        "Archived harvest note",
        "run-001.md",
        "tl.gif",
    ):
        assert leaked not in serialized

    opts = diag["entry"]["options"]
    assert opts[CONF_OUTDOOR_WEATHER_ENTITY] == REDACTED
    assert opts[CONF_OUTDOOR_HUMIDITY_SENSOR] == REDACTED
    assert opts["latitude"] == REDACTED
    assert opts["longitude"] == REDACTED
    assert opts["notes"] == ""
    nested = opts["nested_tuple"][0]
    assert nested["file_path"] == REDACTED
    assert nested["body"] == REDACTED
    assert nested["notes"] == REDACTED
    assert nested["safe_metric"] == 0.0
    assert math.copysign(1.0, nested["safe_metric"]) == 1.0
    assert nested["bad_metric"] is None

    # Subentries preserve HA's canonical order and redact nested tuples inside subentry data.
    assert [s["subentry_id"] for s in diag["entry"]["subentries"]] == [
        "sub_lung",
        "sub_irr",
        "sub_jar",
    ]
    assert diag["entry"]["subentries"][0]["data"]["nested_meta"] == [{"notes": REDACTED}]

    # Runtime payload preserves expected schema, sorts irrigation zones, and redacts stored_state.
    runtime = diag["runtime"]
    assert set(runtime) == {
        "stored_state",
        "in_startup_grace",
        "sensor_degraded",
        "snapshot",
        "result",
        "room_arbitration",
        "irrigation_zones",
    }
    assert list(runtime["irrigation_zones"]) == ["zone_a", "zone_b"]
    assert runtime["room_arbitration"]["status"] == "idle"
    assert runtime["result"]["active_priority"] == 3
    assert runtime["stored_state"]["run_history"][0]["metadata"]["cultivar"] is None


async def test_diagnostics_runtime_with_none_room_arbitration() -> None:
    """Runtime diagnostics cleanly emits ``None`` when no Lung Room arbitration is active."""
    hass = _fake_hass()
    entry = make_growbox_entry(name="No Room Tent")
    entry.mock_state(hass, ConfigEntryState.LOADED)
    entry.runtime_data = _make_runtime_data(
        data=_sample_coordinator_data(with_room_arbitration=False),
    )

    diag = await async_get_config_entry_diagnostics(hass, cast(KrautControlConfigEntry, entry))

    assert diag["runtime"]["room_arbitration"] is None
    assert diag["runtime"]["irrigation_zones"] == {}
    assert "storage" not in diag
    json.dumps(diag, allow_nan=False)


def _fake_hass_with_config(config_dir: Path) -> HomeAssistant:
    """Build a minimal hass double with ``config.path`` and ``async_add_executor_job``."""

    async def _run_sync[T](target: Callable[..., T], *args: Any) -> T:
        return target(*args)

    return cast(
        HomeAssistant,
        SimpleNamespace(
            data={},
            config=SimpleNamespace(path=lambda *parts: str(config_dir.joinpath(*parts))),
            async_add_executor_job=_run_sync,
        ),
    )


async def test_diagnostics_storage_missing_and_non_directory_export_dir(
    tmp_path: Path,
) -> None:
    """Report zeroed storage stats when export dir is missing, a file, or a symlink."""
    hass = _fake_hass_with_config(tmp_path)
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) Unloaded entry with missing export dir omits referenced/missing media counts.
    unloaded = make_growbox_entry(name="Storage Missing Unloaded")
    unloaded.mock_state(hass, ConfigEntryState.NOT_LOADED)
    diag_unloaded = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, unloaded)
    )
    assert diag_unloaded["storage"] == {
        "export_dir_exists": False,
        "export_total_bytes": 0,
        "export_total_mb": 0.0,
        "export_file_count": 0,
        "snapshots_bytes": 0,
        "snapshots_file_count": 0,
        "large_export_warning": False,
        "large_export_warning_threshold_mb": EXPORT_STORAGE_WARNING_BYTES // (1024 * 1024),
    }

    # 2) Loaded entry with referenced media and missing export dir reports all as missing.
    loaded = make_growbox_entry(name="Storage Missing Loaded")
    loaded.mock_state(hass, ConfigEntryState.LOADED)
    state = StoredGrowboxState(
        current_run_journal=[
            RunJournalEntry(
                entry_id="j1",
                timestamp_utc=now_utc,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                media=(
                    JournalMedia(
                        file_path="snapshots/tent/run_001/a.jpg",
                        captured_at=now_utc,
                    ),
                ),
            )
        ],
        run_history=[
            LastRunSummary(
                finished_at=now_utc,
                total_days=10,
                flower_days=0,
                total_energy_kwh=5.0,
                timelapse_paths=(("camera.main", "snapshots/tent/run_000/timelapse.gif"),),
            )
        ],
    )
    loaded.runtime_data = _make_runtime_data(data=_sample_coordinator_data(), state=state)
    diag_loaded = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, loaded)
    )
    assert diag_loaded["storage"]["export_dir_exists"] is False
    assert diag_loaded["storage"]["referenced_media_count"] == 2
    assert diag_loaded["storage"]["missing_media_count"] == 2

    # 3) Regular file or symlink at export_dir path is treated as non-existent safely.
    export_path = tmp_path / EXPORT_DIR_NAME
    export_path.write_bytes(b"not a directory")
    diag_file = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, unloaded)
    )
    assert diag_file["storage"]["export_dir_exists"] is False
    export_path.unlink()

    outside_dir = tmp_path / "outside_dir"
    outside_dir.mkdir()
    (outside_dir / "secret.jpg").write_bytes(b"x" * 2048)
    export_path.symlink_to(outside_dir)
    diag_sym = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, unloaded)
    )
    assert diag_sym["storage"]["export_dir_exists"] is False
    assert diag_sym["storage"]["export_total_bytes"] == 0


async def test_diagnostics_storage_counts_symlinks_fifo_oserror_warning_and_missing_media(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Measure export/snapshot sizes safely, ignore symlinks/FIFOs/OSErrors, and count missing media."""
    hass = _fake_hass_with_config(tmp_path)
    export_dir = tmp_path / EXPORT_DIR_NAME
    snap_dir = export_dir / SNAPSHOTS_SUBDIR_NAME / "secret_tent" / "run_001"
    snap_dir.mkdir(parents=True)
    other_subdir = export_dir / "reports"
    other_subdir.mkdir()

    # Regular files inside export root, reports/, and snapshots/
    root_report = export_dir / "grow_report.md"
    root_report.write_bytes(b"R" * 100)
    nested_report = other_subdir / "extra.json"
    nested_report.write_bytes(b"E" * 50)
    snap_ok = snap_dir / "ok.jpg"
    snap_ok.write_bytes(b"J" * 300)
    tl_ok = snap_dir / "timelapse.gif"
    tl_ok.write_bytes(b"G" * 200)

    # Symlinks (file + dir), non-regular directory at referenced path, and FIFO must be ignored.
    outside_file = tmp_path / "outside_secret.jpg"
    outside_file.write_bytes(b"S" * 10_000)
    outside_dir = tmp_path / "outside_dir"
    outside_dir.mkdir()
    (outside_dir / "big.bin").write_bytes(b"B" * 20_000)

    (export_dir / "link_dir").symlink_to(outside_dir)
    (snap_dir / "link_file.jpg").symlink_to(outside_file)
    (snap_dir / "dir_not_file.jpg").mkdir()
    fifo_path = export_dir / "pipe_entry"
    os.mkfifo(fifo_path)

    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        current_run_journal=[
            RunJournalEntry(
                entry_id="j1",
                timestamp_utc=now_utc,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                media=(
                    JournalMedia(
                        file_path="snapshots/secret_tent/run_001/ok.jpg",
                        captured_at=now_utc,
                    ),
                    JournalMedia(
                        file_path="snapshots/secret_tent/run_001/missing.jpg",
                        captured_at=now_utc,
                    ),
                    JournalMedia(
                        file_path="snapshots/secret_tent/run_001/link_file.jpg",
                        captured_at=now_utc,
                    ),
                    JournalMedia(
                        file_path="snapshots/secret_tent/run_001/dir_not_file.jpg",
                        captured_at=now_utc,
                    ),
                    JournalMedia(
                        file_path="../escape.jpg",
                        captured_at=now_utc,
                    ),
                ),
            ),
            # Duplicate reference to ok.jpg should only be counted once.
            RunJournalEntry(
                entry_id="j2",
                timestamp_utc=now_utc + timedelta(minutes=5),
                run_day=1,
                phase="early_veg",
                phase_day=1,
                media=(
                    JournalMedia(
                        file_path="snapshots/secret_tent/run_001/ok.jpg",
                        captured_at=now_utc + timedelta(minutes=5),
                    ),
                ),
            ),
        ],
        run_history=[
            LastRunSummary(
                finished_at=now_utc,
                total_days=20,
                flower_days=10,
                total_energy_kwh=12.0,
                journal=(
                    RunJournalEntry(
                        entry_id="j-arch",
                        timestamp_utc=now_utc - timedelta(days=5),
                        run_day=1,
                        phase="late_flower",
                        phase_day=1,
                        media=(
                            JournalMedia(
                                file_path="snapshots/secret_tent/run_001/archived_missing.jpg",
                                captured_at=now_utc - timedelta(days=5),
                            ),
                        ),
                    ),
                ),
                timelapse_paths=(
                    ("camera.main", "snapshots/secret_tent/run_001/timelapse.gif"),
                    ("camera.side", "snapshots/secret_tent/run_001/timelapse_missing.gif"),
                ),
            )
        ],
    )

    entry = make_growbox_entry(name="Private Growbox Name")
    entry.mock_state(hass, ConfigEntryState.LOADED)
    entry.runtime_data = _make_runtime_data(data=_sample_coordinator_data(), state=state)

    # Lower threshold to verify warning flips cleanly at boundary without writing 500 MiB.
    monkeypatch.setattr(diagnostics, "EXPORT_STORAGE_WARNING_BYTES", 650)
    diag = await async_get_config_entry_diagnostics(hass, cast(KrautControlConfigEntry, entry))

    storage = diag["storage"]
    assert storage == {
        "export_dir_exists": True,
        "export_total_bytes": 650,
        "export_total_mb": round(650 / (1024 * 1024), 2),
        "export_file_count": 4,
        "snapshots_bytes": 500,
        "snapshots_file_count": 2,
        "large_export_warning": True,
        "large_export_warning_threshold_mb": 0,
        # 6 unique valid paths (ok, missing, link_file, dir_not_file, archived_missing,
        # timelapse.gif, timelapse_missing.gif -> 7 unique paths); ok.jpg + timelapse.gif exist.
        "referenced_media_count": 7,
        "missing_media_count": 5,
    }
    # Verify zero host paths, filenames, or PII appear in the storage section.
    storage_json = json.dumps(storage, allow_nan=False)
    for forbidden in (str(tmp_path), "secret_tent", "ok.jpg", "grow_report.md", "timelapse.gif"):
        assert forbidden not in storage_json

    # Defense-in-depth containment check when symlink pre-check is bypassed.
    base_dir = export_dir.resolve()
    snapshots_root = base_dir / SNAPSHOTS_SUBDIR_NAME
    with patch.object(diagnostics, "has_symlink_component", return_value=False):
        assert (
            diagnostics._is_regular_snapshot_file(
                base_dir,
                snapshots_root,
                "snapshots/secret_tent/run_001/link_file.jpg",
            )
            is False
        )

    # OSError during os.scandir and DirEntry.stat are handled gracefully.
    real_scandir = os.scandir

    def _flaky_scandir(path: Path) -> Any:
        if Path(path) == other_subdir:
            raise OSError("permission denied")
        return real_scandir(path)

    with patch.object(os, "scandir", side_effect=_flaky_scandir):
        exists, total_b, total_f, snap_b, snap_f = diagnostics._scan_export_dir_tree(export_dir)
    assert exists is True
    assert total_b == 600
    assert total_f == 3
    assert snap_b == 500
    assert snap_f == 2

    class _VanishedDirEntry:
        name = "vanished.jpg"
        path = str(export_dir / "vanished.jpg")

        def stat(self, *, follow_symlinks: bool = True) -> os.stat_result:
            del follow_symlinks
            raise OSError("vanished")

    class _FakeScandirCtx:
        def __enter__(self) -> Iterator[_VanishedDirEntry]:
            return iter([_VanishedDirEntry()])

        def __exit__(self, *args: object) -> None:
            return None

    with patch.object(os, "scandir", return_value=_FakeScandirCtx()):
        assert diagnostics._scan_export_dir_tree(export_dir) == (True, 0, 0, 0, 0)


async def test_diagnostics_redacts_binding_name_room_key_heat_wave_and_outdoor_forecast() -> None:
    """Diagnostics redacts binding_name, room_key, heat_wave source_entity_id, and forecast entity_id."""
    hass = _fake_hass()
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    fire_latch = FireShutdownLatch(
        active=True,
        triggered_at_utc=now_utc,
        triggered_by_entities=("binary_sensor.smoke_1",),
        origin_zone="lung_room",
        source_growbox_id="entry_1",
        room_key="secret_cellar_room",
    )
    forecast = OutdoorWeatherForecast(
        days=(WeatherForecastDay(forecast_date=date(2026, 6, 16), high_temp_c=35.0),),
        entity_id="weather.home_berlin",
    )
    advisory = HeatWaveAdvisory(
        severity="warning",
        start_date=date(2026, 6, 16),
        end_date=date(2026, 6, 18),
        peak_date=date(2026, 6, 17),
        peak_temp_c=36.0,
        threshold_c=30.0,
        excess_c=6.0,
        hot_days_count=3,
        days_until_start=1,
        cooling_limited=True,
        recommendations=("shift_lights_to_night",),
        source_entity_id="weather.home_berlin",
    )
    base_data = _sample_coordinator_data(with_room_arbitration=False)
    coord_data = GrowboxCoordinatorData(
        snapshot=dataclasses.replace(
            base_data.snapshot,
            outdoor_forecast=forecast,
            fire_shutdown_latch=fire_latch,
        ),
        result=dataclasses.replace(
            base_data.result,
            heat_wave_advisory=advisory,
            fire_shutdown_latch=fire_latch,
        ),
        room_arbitration=None,
        irrigation_zones={},
        sensor_degraded=False,
        in_startup_grace=False,
    )
    entry = make_growbox_entry(
        name="Privacy Check Tent",
        subentries_data=[
            {
                "subentry_id": "sub_bind",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Secret Bedroom Heater",
                "unique_id": "device_binding:climate.heater",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "climate.heater",
                        CONF_BINDING_NAME: "Secret Bedroom Heater",
                    }
                ),
            }
        ],
    )
    entry.mock_state(hass, ConfigEntryState.LOADED)
    entry.runtime_data = _make_runtime_data(
        data=coord_data,
        state=StoredGrowboxState(fire_shutdown=fire_latch),
    )

    diag = await async_get_config_entry_diagnostics(hass, cast(KrautControlConfigEntry, entry))
    serialized = json.dumps(diag, allow_nan=False)
    for leaked in ("Secret Bedroom Heater", "secret_cellar_room", "weather.home_berlin"):
        assert leaked not in serialized

    assert diag["entry"]["subentries"][0]["data"][CONF_BINDING_NAME] == REDACTED
    runtime = diag["runtime"]
    assert runtime["stored_state"]["fire_shutdown"]["room_key"] == REDACTED
    assert runtime["snapshot"]["fire_shutdown_latch"]["room_key"] == REDACTED
    assert runtime["result"]["fire_shutdown_latch"]["room_key"] == REDACTED
    assert runtime["result"]["heat_wave_advisory"]["source_entity_id"] == REDACTED
    assert runtime["snapshot"]["outdoor_forecast"]["entity_id"] == REDACTED

    # Leave outdoor_forecast: None and entity_id: None completely untouched.
    entry_none = make_growbox_entry(name="No Forecast Tent")
    entry_none.mock_state(hass, ConfigEntryState.LOADED)
    entry_none.runtime_data = _make_runtime_data(data=base_data)
    diag_none = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, entry_none)
    )
    assert diag_none["runtime"]["snapshot"]["outdoor_forecast"] is None

    entry_no_eid = make_growbox_entry(name="No Forecast Entity Tent")
    entry_no_eid.mock_state(hass, ConfigEntryState.LOADED)
    entry_no_eid.runtime_data = _make_runtime_data(
        data=dataclasses.replace(
            base_data,
            snapshot=dataclasses.replace(
                base_data.snapshot,
                outdoor_forecast=OutdoorWeatherForecast(days=(), entity_id=None),
            ),
        )
    )
    diag_no_eid = await async_get_config_entry_diagnostics(
        hass, cast(KrautControlConfigEntry, entry_no_eid)
    )
    assert diag_no_eid["runtime"]["snapshot"]["outdoor_forecast"] == {"days": [], "entity_id": None}


async def test_diagnostics_redacts_source_mother_label_in_runtime_state(
    hass: HomeAssistant,
) -> None:
    """User-supplied source_mother_label in run metadata is always redacted in diagnostics."""
    entry = make_growbox_entry(name="Clone Tent")
    entry.mock_state(hass, ConfigEntryState.LOADED)
    state = StoredGrowboxState(
        active_phase=GrowthPhase.PROPAGATION,
        current_run_metadata=RunMetadata(
            run_name="Clone Batch 1",
            source_mother_entry_id="mom_entry_id",
            source_mother_run_id="run-001",
            source_mother_label="Secret Cellar Mother Plant",
        ),
    )
    entry.runtime_data = _make_runtime_data(data=_sample_coordinator_data(), state=state)

    diag = await async_get_config_entry_diagnostics(hass, cast(KrautControlConfigEntry, entry))
    serialized = json.dumps(diag, allow_nan=False)
    assert "Secret Cellar Mother Plant" not in serialized
    assert "mom_entry_id" not in serialized
    meta = diag["runtime"]["stored_state"]["current_run_metadata"]
    assert meta[CONF_SOURCE_MOTHER_LABEL] == REDACTED
    assert meta[CONF_SOURCE_MOTHER_ENTRY_ID] == REDACTED
    assert meta[CONF_SOURCE_MOTHER_RUN_ID] == REDACTED
