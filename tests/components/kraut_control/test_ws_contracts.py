"""Contract tests verifying Python WS handlers & payload builders match schemas and generated TS."""

from __future__ import annotations

import base64
import inspect
import math
import re
import typing
from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from types import MappingProxyType
from typing import Any, Final, Literal, NotRequired, ReadOnly, Required, TypedDict

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.weather import WeatherEntityFeature
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SWITCH,
    CONF_CAMERA_VIEW,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_FIRE_DETECTORS,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_RECIPE_NAME,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    EXPORT_DIR_NAME,
    HARVEST_SLOT_END_OF_DARK,
    JOURNAL_TAG_TRICHOME_CHECK,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MAX_EXHAUST_PCT,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_VENTILATION,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    GrowthPhase,
    IrrigationMode,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    LimitInfo,
    OperatingMode,
    PriorityTier,
    SensorPlacement,
    SensorPlausibilityFault,
    ZoneKind,
    create_lights_on_shift,
)
from custom_components.kraut_control.engine.models import (
    ActionHint,
    LimitedActuatorSummary,
    UnmetDemandCounters,
)
from custom_components.kraut_control.frontend import schemas as ws_schemas
from custom_components.kraut_control.frontend import subscriptions as ws_subscriptions
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
    WS_TYPE_ACTIVITY_HISTORY,
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_AI_UPLOAD_PHOTO,
    WS_TYPE_CAMERA_OVERVIEW,
    WS_TYPE_CLIMATE_TARGETS,
    WS_TYPE_CURING_OVERVIEW,
    WS_TYPE_DASHBOARD_CONFIG,
    WS_TYPE_EXPORT_SETTINGS,
    WS_TYPE_FIELD_GUIDE_CONFIG,
    WS_TYPE_GROWBOX_OVERVIEW,
    WS_TYPE_IMPORT_SETTINGS,
    WS_TYPE_IRRIGATION_OVERVIEW,
    WS_TYPE_ISSUE_REPORT,
    WS_TYPE_JOURNAL,
    WS_TYPE_LIGHT_CYCLE,
    WS_TYPE_NAV_SUMMARY,
    WS_TYPE_PHASE_TIP,
    WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
    WS_TYPE_RUN_OVERVIEW,
    WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
    WS_TYPE_SET_SENSOR_CALIBRATION,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_SNOOZE_ACTION_HINT,
    WS_TYPE_STATUS_TELEMETRY,
    WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
    WS_TYPE_UPDATE_SETTING,
)
from custom_components.kraut_control.frontend.schemas import (
    AcknowledgeFireShutdownPayload,
    ActivityHistoryPayload,
    ActuatorOverviewPayload,
    AiUploadPhotoPayload,
    CameraOverviewPayload,
    ClimateTargetsPayload,
    CuringOverviewPayload,
    FieldGuideConfig,
    GrowboxOverviewPayload,
    IrrigationOverviewPayload,
    IssueReportPayload,
    JournalPayload,
    LightCyclePayload,
    NavSummaryPayload,
    PhaseTipPayload,
    ResetSetupRecommendationsPayload,
    RunOverviewPayload,
    SaveAiCheckJournalPayload,
    SensorCalibrationUpdatePayload,
    SettingsCatalogPayload,
    SettingsExportPayload,
    SettingsImportResultPayload,
    SettingsUpdateResultPayload,
    StatusAlertConfigPayload,
    StatusTelemetryPayload,
)
from custom_components.kraut_control.frontend.subscriptions import async_notify_frontend_update
from custom_components.kraut_control.frontend.ws_api import WIDGET_COMMAND_SPECS
from custom_components.kraut_control.persistence import (
    JournalMedia,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
)
from custom_components.kraut_control.runs.snapshots import timelapse_rel_path_for_run
from tools import generate_ws_types as ws_gen
from tools.generate_ws_types import OUTPUT_PATH, generate_ts_source

from ._helpers import (
    ContractCoverage as _ContractCoverage,
)
from ._helpers import (
    FakeWsConnection,
    as_ws_conn,
    assert_json_wire_safe,
    assert_matches_typeddict,
    create_tent,
    make_growbox_entry,
    make_jpeg_bytes,
    patch_camera_fetch,
)

_PNG_1X1: Final[bytes] = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
)
_GIF_1X1: Final[bytes] = (
    b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x00\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"
)

# Canary values that must never surface verbatim in any WS response.
_CONTRACT_FORBIDDEN_SECRETS: Final[tuple[str, ...]] = (
    "sk-contractSecretApiKey1234567890",
    "ghp_contractSecretToken1234567890abcd",
    "rtsp://camuser:campass@10.0.0.42/stream",
)

# Card-config-only YAML options and single-locale legacy fallbacks never emitted by WS builders.
_CARD_CONFIG_ONLY_FIELDS: Final[Mapping[type[Any], frozenset[str]]] = MappingProxyType(
    {
        FieldGuideConfig: frozenset({"growbox", "initial_tab"}),
        ws_schemas.SetupAdvisorReport: frozenset(
            {"capabilities", "recommendations", "setup_stage_label"}
        ),
        StatusAlertConfigPayload: frozenset({"icon", "name"}),
    }
)

# Closed-domain schema Literal aliases whose full value set must be exercised by live payloads.
_EXHAUSTED_LITERAL_ALIASES: Final[tuple[typing.TypeAliasType, ...]] = (
    ws_schemas.ActivityCategory,
    ws_schemas.ActivityHistoryRange,
    ws_schemas.ActivityHistoryScope,
    ws_schemas.ActivityMarkerTone,
    ws_schemas.ActivityZoneKind,
    ws_schemas.ActuatorScope,
    ws_schemas.CalibrationSensorScope,
    ws_schemas.CameraCaptureBlockReason,
    ws_schemas.CameraViewMode,
    ws_schemas.ClimateProbeMetric,
    ws_schemas.ClimateTargetsScope,
    ws_schemas.HarvestReferenceBasis,
    ws_schemas.HarvestSlotPreference,
    ws_schemas.IrrigationPulseCapReason,
    ws_schemas.JournalMediaSource,
    ws_schemas.JournalRunStatus,
    ws_schemas.LightsOnShiftDirection,
    ws_schemas.OverviewActionHintSeverity,
    ws_schemas.OverviewTimerKind,
    ws_schemas.RunPhasePlanStatus,
    ws_schemas.SettingsControlDomain,
    ws_schemas.SettingsOptionScope,
    ws_schemas.SettingsOptionValueType,
    ws_schemas.SettingsSourceKind,
    ws_schemas.TransitionAction,
)

# Literal aliases used strictly by user YAML card config (never populated in live WS responses).
_CARD_CONFIG_ONLY_LITERAL_ALIASES: Final[frozenset[typing.TypeAliasType]] = frozenset(
    {ws_schemas.FieldGuideTabKey}
)

_GROWBOX_WIDGET_WS_CONTRACTS: Final[tuple[tuple[str, type[Any], str], ...]] = (
    (WS_TYPE_NAV_SUMMARY, NavSummaryPayload, "nav_summary"),
    (WS_TYPE_CLIMATE_TARGETS, ClimateTargetsPayload, "climate_targets"),
    (WS_TYPE_LIGHT_CYCLE, LightCyclePayload, "light_cycle"),
    (WS_TYPE_ACTUATOR_OVERVIEW, ActuatorOverviewPayload, "actuator_overview"),
    (WS_TYPE_JOURNAL, JournalPayload, "journal"),
    (WS_TYPE_PHASE_TIP, PhaseTipPayload, "phase_tip"),
    (WS_TYPE_GROWBOX_OVERVIEW, GrowboxOverviewPayload, "growbox_overview"),
    (WS_TYPE_STATUS_TELEMETRY, StatusTelemetryPayload, "status_telemetry"),
    (WS_TYPE_IRRIGATION_OVERVIEW, IrrigationOverviewPayload, "irrigation_overview"),
    (WS_TYPE_CURING_OVERVIEW, CuringOverviewPayload, "curing_overview"),
    (WS_TYPE_RUN_OVERVIEW, RunOverviewPayload, "run_overview"),
    (WS_TYPE_CAMERA_OVERVIEW, CameraOverviewPayload, "camera_overview"),
    (WS_TYPE_SETTINGS_CATALOG, SettingsCatalogPayload, "settings_catalog"),
)

_WIDGET_SCHEMA_BY_WS_TYPE: Final[Mapping[str, tuple[type[Any], str]]] = {
    WS_TYPE_FIELD_GUIDE_CONFIG: (FieldGuideConfig, "field_guide_config"),
    **{ws_type: (schema, label) for ws_type, schema, label in _GROWBOX_WIDGET_WS_CONTRACTS},
}

_CUSTOM_WS_TYPES: Final[frozenset[str]] = frozenset(
    {
        WS_TYPE_DASHBOARD_CONFIG,
        WS_TYPE_AI_UPLOAD_PHOTO,
        WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
        WS_TYPE_SNOOZE_ACTION_HINT,
        WS_TYPE_UPDATE_SETTING,
        WS_TYPE_SET_SENSOR_CALIBRATION,
        WS_TYPE_EXPORT_SETTINGS,
        WS_TYPE_IMPORT_SETTINGS,
        WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
        WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
        WS_TYPE_ISSUE_REPORT,
        WS_TYPE_ACTIVITY_HISTORY,
        WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
    }
)


type _SampleTag = Literal["a", "b"]


class _SampleNested(TypedDict):
    flag: bool
    count: int
    ratio: float
    kind: _SampleTag
    opt: NotRequired[str | None]
    note: ReadOnly[NotRequired[str]]


class _SampleOuter(TypedDict):
    items: list[_SampleNested]
    seq: Sequence[int]
    pair: tuple[float, float]
    extra: ReadOnly[dict[str, int]]


class _SamplePartial(TypedDict, total=False):
    req: ReadOnly[Required[str]]
    opt: ReadOnly[NotRequired[int]]


class _SampleAnyBox(TypedDict):
    raw: dict[str, Any]


class _SampleUnionA(TypedDict):
    kind: Literal["a"]
    score: int


class _SampleUnionB(TypedDict):
    kind: Literal["b"]
    label: str


class _SampleUnionHolder(TypedDict):
    item: _SampleUnionA | _SampleUnionB


def _valid_sample_outer(**overrides: Any) -> dict[str, Any]:
    """Return a fresh valid ``_SampleOuter`` payload with optional field overrides."""
    payload: dict[str, Any] = {
        "items": [{"flag": True, "count": 2, "ratio": 1, "kind": "a", "opt": None}],
        "seq": (1, 2, 3),
        "pair": [1.0, 2.5],
        "extra": {"k": 3},
    }
    payload.update(overrides)
    return payload


def _without_volatile_clock(payload: Mapping[str, Any]) -> dict[str, Any]:
    """Return ``payload`` without wall-clock fields for deterministic one-shot/push comparison."""
    return {k: v for k, v in payload.items() if k not in ws_subscriptions._VOLATILE_CLOCK_KEYS}


async def _call_ws_command(
    hass: HomeAssistant,
    msg: Mapping[str, Any],
    *,
    is_admin: bool = True,
    user_id: str = "contract-user",
) -> Any:
    """Invoke a registered one-shot WS command through its probatio schema and return its result."""
    ws_type = str(msg["type"])
    handler, schema = hass.data["websocket_api"][ws_type]
    conn = FakeWsConnection(is_admin=is_admin, user_id=user_id)
    handler(hass, as_ws_conn(conn), schema(dict(msg)))
    await hass.async_block_till_done(wait_background_tasks=True)
    assert not conn.errors, f"{ws_type} returned WS errors: {conn.errors}"
    assert len(conn.results) == 1, f"{ws_type} expected 1 result, got {conn.results!r}"
    msg_id, payload = conn.results[0]
    assert msg_id == msg["id"], f"{ws_type} result id mismatch: {msg_id!r} != {msg['id']!r}"
    return payload


async def _subscribe_ws_initial_payload(
    hass: HomeAssistant,
    msg: Mapping[str, Any],
    *,
    is_admin: bool = True,
    user_id: str = "contract-user",
) -> Any:
    """Subscribe to a WS command, return its initial event payload, and cleanly unsubscribe."""
    ws_type = str(msg["type"])
    msg_id = int(msg["id"])
    handler, schema = hass.data["websocket_api"][ws_type]
    conn = FakeWsConnection(is_admin=is_admin, user_id=user_id)
    handler(hass, as_ws_conn(conn), schema(dict(msg)))
    try:
        await conn.wait_for_messages(1)
        await hass.async_block_till_done(wait_background_tasks=True)
    finally:
        unsub = conn.subscriptions.pop(msg_id, None)
        if unsub is not None:
            unsub()
    assert not conn.errors, f"{ws_type} returned WS errors: {conn.errors}"
    assert conn.results == [(msg_id, None)], f"{ws_type} unexpected ack: {conn.results!r}"
    assert conn.messages[0]["id"] == msg_id
    return conn.messages[0]["event"]


def _all_schema_typeddicts() -> set[type[Any]]:
    """Return every TypedDict class exported by ``frontend.schemas``."""
    return {
        obj
        for name, obj in inspect.getmembers(ws_schemas)
        if not name.startswith("_") and typing.is_typeddict(obj)
    }


def _all_schema_literal_aliases() -> set[typing.TypeAliasType]:
    """Return every PEP 695 ``Literal`` type alias exported by ``frontend.schemas``."""
    return {
        obj
        for name, obj in inspect.getmembers(ws_schemas)
        if not name.startswith("_")
        and isinstance(obj, typing.TypeAliasType)
        and typing.get_origin(obj.__value__) is Literal
    }


def _literal_values(alias: typing.TypeAliasType) -> frozenset[Any]:
    """Extract the literal member values from a PEP 695 ``type X = Literal[...]`` alias."""
    return frozenset(typing.get_args(alias.__value__))


def test_recursive_typeddict_validator_rejects_type_violations() -> None:
    """Ensure the validator enforces types, strict JSON wire safety, coverage, and secret guards."""
    visited: set[type[Any]] = set()
    coverage = _ContractCoverage()
    # ReadOnly[NotRequired[str]] omitted and Sequence[int] passed as tuple both succeed.
    wire = assert_matches_typeddict(
        _valid_sample_outer(),
        _SampleOuter,
        label="valid_omitted_readonly_opt",
        visited=visited,
        coverage=coverage,
    )
    assert '"kind": "a"' in wire
    assert visited == {_SampleOuter, _SampleNested}
    assert coverage.typeddicts == {_SampleOuter, _SampleNested}
    assert coverage.non_none_fields[_SampleNested] == {"flag", "count", "ratio", "kind"}
    assert coverage.literal_values[_SampleTag] == {"a"}

    # ReadOnly[NotRequired[str]] present with valid str and Sequence[int] as list both succeed.
    assert_matches_typeddict(
        _valid_sample_outer(
            items=[
                {"flag": False, "count": 0, "ratio": 1.5, "kind": "b", "note": "present"},
            ],
            seq=[4, 5],
        ),
        _SampleOuter,
        label="valid_present_readonly_opt",
        coverage=coverage,
    )
    assert coverage.literal_values[_SampleTag] == {"a", "b"}
    assert "note" in coverage.non_none_fields[_SampleNested]

    # Failed union branches must never pollute coverage.
    union_cov = _ContractCoverage()
    assert_matches_typeddict(
        {"item": {"kind": "b", "label": "ok"}},
        _SampleUnionHolder,
        label="union_backtrack",
        coverage=union_cov,
    )
    assert union_cov.typeddicts == {_SampleUnionHolder, _SampleUnionB}
    assert _SampleUnionA not in union_cov.non_none_fields

    # Reject MappingProxyType, wrong primitive types, non-finite floats, and bad Literals.
    with pytest.raises(AssertionError, match="expected dict"):
        assert_matches_typeddict(
            MappingProxyType(_valid_sample_outer()),
            _SampleOuter,
            label="mapping_proxy_root",
        )
    for overrides, pattern in (
        ({"flag": 1}, "expected bool"),
        ({"count": True}, "expected int"),
        ({"ratio": False}, "expected float"),
        ({"ratio": math.nan}, "finite"),
        ({"ratio": math.inf}, "finite"),
        ({"ratio": -math.inf}, "finite"),
        ({"kind": "c"}, "Literal"),
        ({"note": 123}, "expected str"),
    ):
        item = {"flag": True, "count": 1, "ratio": 1.5, "kind": "a", **overrides}
        with pytest.raises(AssertionError, match=pattern):
            assert_matches_typeddict(_valid_sample_outer(items=[item]), _SampleOuter, label=pattern)

    # Strict JSON wire-safety rejects NaN and unserializable objects even inside dict[str, Any].
    for bad_raw in ({"x": math.nan}, {"x": object()}):
        with pytest.raises(AssertionError, match="strict JSON wire-safe"):
            assert_matches_typeddict({"raw": bad_raw}, _SampleAnyBox, label="bad_json_any")

    # Secret guards reject explicit secrets and well-known token/API-key/credential patterns.
    with pytest.raises(AssertionError, match="leaked secret"):
        assert_matches_typeddict(
            {"req": "contains my-secret-value"},
            _SamplePartial,
            label="explicit_secret",
            forbid_secrets=("my-secret-value",),
        )
    for leaked in (
        "Bearer eyJhbGciOiJIUzI1NiJ9.payload12345.sig12345678",
        "Basic dXNlcjpwYXNz",
        "key=sk-testSecretApiKey12345678",
        "token=ghp_1234567890abcdefghijklmn",
        "pat=github_pat_1234567890abcdefghijkl",
        "stream=rtsp://admin:pass@192.168.1.9/live",
        "url=https://user:secret@example.invalid/hook",
    ):
        with pytest.raises(AssertionError, match="secret pattern"):
            assert_matches_typeddict({"req": leaked}, _SamplePartial, label="leaked_pattern")
    # Plain UI prose like "Basic monitoring" must not trip the Basic-auth Base64 pattern.
    assert_matches_typeddict({"req": "Basic monitoring"}, _SamplePartial, label="prose_basic")

    # Reject str/bytes for Sequence, bad partial keys, missing/extra keys, and wrong tuple lengths.
    for bad_seq in ("123", b"123", bytearray(b"123")):
        with pytest.raises(AssertionError, match="expected Sequence"):
            assert_matches_typeddict(_valid_sample_outer(seq=bad_seq), _SampleOuter, label="badseq")
    with pytest.raises(AssertionError, match="expected int"):
        assert_matches_typeddict(_valid_sample_outer(seq=[1, True]), _SampleOuter, label="boolseq")
    assert_matches_typeddict({"req": "ok"}, _SamplePartial, label="partial_valid_min")
    assert_matches_typeddict({"req": "ok", "opt": 7}, _SamplePartial, label="partial_valid_full")
    with pytest.raises(AssertionError, match="missing required keys"):
        assert_matches_typeddict({}, _SamplePartial, label="partial_missing_req")
    with pytest.raises(AssertionError, match="expected int"):
        assert_matches_typeddict({"req": "ok", "opt": "x"}, _SamplePartial, label="partial_bad_opt")
    missing_extra = _valid_sample_outer()
    del missing_extra["extra"]
    with pytest.raises(AssertionError, match="missing required keys"):
        assert_matches_typeddict(missing_extra, _SampleOuter, label="missing_key")
    with pytest.raises(AssertionError, match="undeclared extra keys"):
        assert_matches_typeddict(_valid_sample_outer(unexpected=1), _SampleOuter, label="extra_key")
    with pytest.raises(AssertionError, match="expected tuple of length 2"):
        assert_matches_typeddict(_valid_sample_outer(pair=[1.0]), _SampleOuter, label="short_tuple")


def test_generated_ws_types_and_schema_exports_are_in_sync(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Generated ``ws_types.ts`` and ``schemas.__all__`` must match ``frontend/schemas/`` exactly."""
    expected = generate_ts_source()
    actual = OUTPUT_PATH.read_text(encoding="utf-8")
    assert actual == expected, (
        "frontend/src/generated/ws_types.ts is out of sync with frontend/schemas/ — run `make ws-types`"
    )
    assert ws_gen.main(["--check"]) == 0
    stale_out = tmp_path / "ws_types.ts"
    stale_out.write_text("// stale\n", encoding="utf-8")
    monkeypatch.setattr(ws_gen, "OUTPUT_PATH", stale_out)
    monkeypatch.setattr(ws_gen, "REPO_ROOT", tmp_path)
    assert ws_gen.main(["--check"]) == 1
    assert stale_out.read_text(encoding="utf-8") == "// stale\n"

    all_schemas = _all_schema_typeddicts()
    assert all_schemas, "Expected TypedDict schemas exported from frontend.schemas"
    for td in all_schemas:
        assert typing.get_type_hints(td, include_extras=True), (
            f"Expected annotations on {td.__name__}"
        )

    declared_symbols = {
        name
        for name, obj in inspect.getmembers(ws_schemas)
        if not name.startswith("_")
        and (isinstance(obj, typing.TypeAliasType) or typing.is_typeddict(obj))
    }
    assert ws_schemas.__all__ == sorted(set(ws_schemas.__all__))
    assert set(ws_schemas.__all__) == declared_symbols
    exported_ts = set(re.findall(r"^export (?:type|interface) (\w+)\b", expected, re.MULTILINE))
    assert exported_ts == declared_symbols


async def _setup_rich_contract_tent(hass: HomeAssistant) -> tuple[ConfigEntry[Any], str]:
    """Create a flowering tent with dual probes, camera, lung room, irrigation, curing, & recipe."""
    hass.states.async_set("sensor.t1_top", "26.4")
    hass.states.async_set("sensor.t1_low", "22.0")
    hass.states.async_set("sensor.h1_top", "50.0")
    hass.states.async_set("sensor.h1_low", "58.0")
    hass.states.async_set("sensor.room_t", "20.5")
    hass.states.async_set("sensor.room_h", "48.0")
    hass.states.async_set("switch.room_dehum", "off")
    hass.states.async_set("fan.room_supply", "on", {"percentage": 40})
    hass.states.async_set("fan.room_extract", "on", {"percentage": 35})
    hass.states.async_set("sensor.vwc_z1", "44.0")
    hass.states.async_set("sensor.res_ec", "1.6")
    hass.states.async_set("sensor.res_ph", "5.9")
    hass.states.async_set("sensor.res_temp", "19.5")
    hass.states.async_set("switch.pump_z1", "off")
    hass.states.async_set("valve.z1", "closed")
    hass.states.async_set("sensor.jar_h", "65.5")
    hass.states.async_set("sensor.jar_t", "19.2")
    hass.states.async_set("sensor.ir_leaf", "23.4")
    hass.states.async_set("camera.tent_cam", "idle")
    hass.states.async_set("light.led", "on", {"brightness": 204})
    hass.states.async_set("sensor.power_w", "250.0")
    hass.states.async_set("sensor.tent_ppfd", "720.0")
    hass.states.async_set("sensor.tent_co2", "950.0")
    hass.states.async_set("binary_sensor.tent_door", "off")
    hass.states.async_set("binary_sensor.leak", "off")
    hass.states.async_set("humidifier.hum", "off")
    hass.states.async_set("switch.tent_dehum", "on")
    hass.states.async_set("number.uis_speed", "4", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_mode", "VPD")
    hass.states.async_set("switch.uis_plug", "on")

    entry = await create_tent(hass, "Contract Tent", with_uis=True)
    name = entry.title
    existing_bindings = [
        {
            **b,
            **(
                {"power_switch": "switch.uis_plug", "power_sensor": "sensor.power_w"}
                if b.get("role") == ActuatorRole.EXHAUST_FAN.value
                else {}
            ),
        }
        for b in entry.data.get(CONF_DEVICE_BINDINGS, ())
    ]
    existing_bindings.append({"role": CONF_DEHUMIDIFIER, "control": "switch.tent_dehum"})

    hass.config_entries.async_update_entry(
        entry,
        data={
            **entry.data,
            CONF_TEMP_SENSORS: ["sensor.t1_top", "sensor.t1_low"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1_top", "sensor.h1_low"],
            CONF_DEVICE_BINDINGS: existing_bindings,
        },
        options={
            **entry.options,
            CONF_SENSOR_PLACEMENTS: {
                "sensor.t1_top": SensorPlacement.CANOPY.value,
                "sensor.t1_low": SensorPlacement.LOWER.value,
                "sensor.h1_top": SensorPlacement.CANOPY.value,
                "sensor.h1_low": SensorPlacement.LOWER.value,
            },
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir_leaf",
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.t1_top": {"offset": 0.5, "calibrated_at": "2025-01-01"},
                "sensor.jar_h": {"offset": -1.5, "calibrated_at": "2026-06-01"},
                "sensor.jar_t": {"offset": 0.4, "calibrated_at": "2026-06-01"},
            },
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam", "label": "Canopy Cam"}],
            CONF_CAMERA_VIEW: "auto",
            CONF_AI_TASK_ENTITY: "ai_task.demo",
            CONF_PPFD_SENSOR: "sensor.tent_ppfd",
            CONF_CO2_SENSOR: "sensor.tent_co2",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.tent_door",
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            OPT_DAY_TEMP_OFFSET_C: 1.5,
            OPT_MAX_EXHAUST_PCT: 55.0,
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.35,
        },
    )
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    # Add lung room (dual-channel ventilation), irrigation zone, curing container, and phase recipe.
    lr_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": "user"},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_flow["flow_id"]),
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.room_supply",
                CONF_ROOM_EXTRACT_FAN: "fan.room_extract",
            },
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "switch.room_dehum",
            },
        },
    )
    irr_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": "user"},
    )
    await hass.config_entries.subentries.async_configure(
        str(irr_flow["flow_id"]),
        {
            CONF_ZONE_NAME: "Coco Zone 1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: "moisture_autopilot",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_z1",
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc_z1",
            SECTION_IRRIGATION_SENSORS: {
                CONF_EC_SENSOR: "sensor.res_ec",
                CONF_PH_SENSOR: "sensor.res_ph",
                CONF_WATER_TEMP_SENSOR: "sensor.res_temp",
            },
        },
    )
    jar_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": "user"},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar_flow["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_h",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_t",
        },
    )
    recipe_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": "user"},
    )
    await hass.config_entries.subentries.async_configure(
        str(recipe_flow["flow_id"]),
        {
            CONF_RECIPE_NAME: "Custom Bloom",
            CONF_BASE_PHASE: GrowthPhase.EARLY_FLOWER.value,
        },
    )
    await hass.async_block_till_done()
    return entry, name


async def _seed_rich_contract_state(hass: HomeAssistant, entry: ConfigEntry[Any]) -> None:
    """Seed run metadata, archived history, timelapses, overrides, limits, and action hints."""
    coord = entry.runtime_data.coordinator
    now_utc = datetime.now(UTC)

    await coord.async_set_phase_plan(phase_days={"early_flower": 35, "late_flower": 14})
    await coord.async_add_journal_entry(
        content="80% cloudy trichomes",
        tags=(JOURNAL_TAG_TRICHOME_CHECK,),
        trichome_clear_pct=10,
        trichome_cloudy_pct=80,
        trichome_amber_pct=10,
    )

    # Create real timelapse GIFs on disk so journal & camera cards expose timelapse_url.
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    cur_tl_rel = timelapse_rel_path_for_run(
        entry.title, coord.stored_state.current_run_id, camera_id="camera.tent_cam", is_primary=True
    )
    arch_tl_rel = timelapse_rel_path_for_run(
        entry.title, "run-000", camera_id="camera.tent_cam", is_primary=True
    )
    for rel in (cur_tl_rel, arch_tl_rel):
        path = export_dir / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(_GIF_1X1)

    snap_old = RunJournalEntry(
        entry_id="snap-old",
        timestamp_utc=now_utc - timedelta(days=7),
        run_day=8,
        phase="early_flower",
        phase_day=8,
        tags=("snapshot",),
        content="Stacking nicely",
        starred=True,
        canopy_temp_c=24.2,
        canopy_rh_pct=50.5,
        leaf_vpd_kpa=1.22,
        media=(
            JournalMedia(
                file_path="snapshots/contract_tent/run-001/day008.jpg",
                captured_at=now_utc - timedelta(days=7),
                slot_key="2026-12-13:solar_noon",
                camera_id="camera.tent_cam",
                camera_label="Canopy Cam",
            ),
        ),
    )
    snap_new = RunJournalEntry(
        entry_id="snap-new",
        timestamp_utc=now_utc - timedelta(hours=2),
        run_day=15,
        phase="early_flower",
        phase_day=15,
        tags=("snapshot",),
        canopy_temp_c=24.6,
        canopy_rh_pct=49.8,
        leaf_vpd_kpa=1.26,
        media=(
            JournalMedia(
                file_path="snapshots/contract_tent/run-001/day015.jpg",
                captured_at=now_utc - timedelta(hours=2),
                slot_key="2026-12-20:solar_noon",
                camera_id="camera.tent_cam",
                camera_label="Canopy Cam",
            ),
        ),
    )
    coord.stored_state.current_run_journal.extend([snap_old, snap_new])
    coord.stored_state.current_run_metadata = RunMetadata(
        run_name="Winter Harvest",
        cultivar="Kraut Kush",
        breeder="Test Lab",
        plant_count=4,
        substrate_note="70/30 Coco",
        expected_harvest_day=70,
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
    )
    coord.stored_state.current_run_phase_history = [
        PhaseRecord(
            phase=GrowthPhase.EARLY_VEG.value,
            started_at=now_utc - timedelta(days=30),
            ended_at=now_utc - timedelta(days=15),
            duration_days=15,
            energy_kwh=40.0,
        ),
        PhaseRecord(
            phase=GrowthPhase.EARLY_FLOWER.value,
            started_at=now_utc - timedelta(days=15),
            custom_recipe_name="Custom Bloom",
            energy_kwh=45.0,
        ),
    ]
    coord.stored_state.run_history = [
        LastRunSummary(
            finished_at=now_utc - timedelta(days=40),
            started_at=now_utc - timedelta(days=120),
            total_days=80,
            flower_days=56,
            total_energy_kwh=120.0,
            average_stability_score=91.5,
            run_id="run-000",
            run_number=1,
            metadata=RunMetadata(
                run_name="Autumn Run",
                cultivar="Northern Kraut",
                breeder="Alpine Seeds",
                plant_count=3,
                substrate_note="Living Soil",
                dry_yield_grams=240.0,
                expected_harvest_day=80,
            ),
            notes="Smooth finish with clean dry.",
            timelapse_paths=(("camera.tent_cam", arch_tl_rel),),
        )
    ]

    # Mark active custom recipe, curing jar burp timestamp, timed exclusion, and manual hold.
    coord.stored_state.custom_recipe_subentry_id = next(iter(coord.custom_recipe_subentries))
    jar_sub_id = next(iter(coord.curing_container_subentries)).subentry_id
    coord.stored_state.curing_last_burped[jar_sub_id] = now_utc - timedelta(hours=6)
    coord.override_tracker.restore_exclusions(
        {"humidifier.hum": now_utc + timedelta(hours=2)},
        now_utc=now_utc,
    )
    coord.override_tracker.restore_holds(
        {"light.led": now_utc + timedelta(minutes=25)},
        now_utc=now_utc,
    )

    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        carbon_filter_wear_hours=7800.0,
        run_stability_sum_hours=3600.0,
        run_stability_hours=40.0,
        lights_on_shift=create_lights_on_shift(
            current_time=coord.controller_config().lights_on_time,
            target_time=time(8, 0),
            max_minutes_per_day=30,
            now_utc=now_utc,
        ),
        energy=replace(
            coord.stored_state.counters.energy,
            energy_kwh_current_run=120.0,
            lifetime_energy_kwh=240.0,
            phase_energy_kwh=45.0,
            phase_energy_hours=120.0,
            role_energy_kwh=(("grow_light", 95.0), ("exhaust_fan", 25.0)),
        ),
        unmet_demand=UnmetDemandCounters(
            observed_hours=120.0,
            unmet_dehumidify_hours=36.0,
            unmet_cooling_hours=24.0,
        ),
    )
    coord.stored_state.maintenance_pause_until = now_utc + timedelta(minutes=20)
    await coord.async_request_refresh()
    await hass.async_block_till_done()
    # Set inspection_light_until after refresh so flowering refresh does not immediately clear it.
    coord.stored_state.inspection_light_until = now_utc + timedelta(minutes=10)

    # Patch tick outputs with limits, binary target_hint, conflict, advisor advice, and action hints.
    assert coord.data is not None
    exhaust_act_id = next(
        aid for aid, adp in coord.adapters.items() if adp.role is ActuatorRole.EXHAUST_FAN
    )
    sample_limit = LimitInfo(
        kind="user_max",
        unconstrained_pct=85.0,
        applied_pct=55.0,
        safety_purge_capped=False,
    )
    base_cmds = coord.data.result.planned_commands or coord.data.result.commands
    patched_cmds = tuple(
        replace(c, limit=sample_limit) if c.role is ActuatorRole.EXHAUST_FAN else c
        for c in base_cmds
        if c.role is not ActuatorRole.DEHUMIDIFIER
    )
    if not any(c.role is ActuatorRole.EXHAUST_FAN for c in patched_cmds):
        patched_cmds = (
            *patched_cmds,
            ActuatorCommand(
                actuator_id=exhaust_act_id,
                role=ActuatorRole.EXHAUST_FAN,
                turn_on=True,
                level_pct=55.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="exhaust_cooling",
                limit=sample_limit,
            ),
        )
    patched_cmds = (
        *patched_cmds,
        ActuatorCommand(
            actuator_id="switch.tent_dehum",
            role=ActuatorRole.DEHUMIDIFIER,
            turn_on=True,
            level_pct=50.0,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="dehumidify_vpd",
        ),
    )
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            commands=patched_cmds,
            planned_commands=patched_cmds,
            climate_conflict="cooling_vs_humidifying",
            advisor_recommendation="Raise exhaust cap slightly to reduce humidity buildup.",
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id=exhaust_act_id,
                    kind="user_max",
                    unconstrained_pct=85.0,
                    applied_pct=55.0,
                    relevant=True,
                    safety_purge_capped=False,
                ),
            ),
            action_hints=(
                ActionHint(
                    code="open_window_cool",
                    severity="warning",
                    since_utc=now_utc - timedelta(minutes=30),
                ),
                ActionHint(
                    code="check_filter",
                    severity="info",
                    since_utc=now_utc - timedelta(minutes=15),
                ),
            ),
        ),
    )


async def _validate_primary_and_ai_ws_contracts(
    hass: HomeAssistant,
    name: str,
    coverage: _ContractCoverage,
) -> None:
    """Validate SaveAiCheckJournalPayload, all 13 growbox widget WS commands, and FieldGuideConfig."""
    with patch_camera_fetch(make_jpeg_bytes()):
        save_ai_payload = await _call_ws_command(
            hass,
            {
                "id": 78,
                "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
                "growbox": name,
                "title": "Canopy climate looks balanced",
                "content": "Detailed AI check notes.",
                "attach_camera_snapshot": True,
                "uploaded_photos": [
                    base64.b64encode(_PNG_1X1).decode("ascii"),
                ],
                "ai_metadata": {
                    "source": "ai",
                    "ai_task_entity": "ai_task.demo",
                    "language": "en",
                    "focus": "climate",
                    "included_sections": ["statistics", "irrigation"],
                    "camera_attached": True,
                    "user_photos_attached": 1,
                    "turn_count": 1,
                },
            },
        )
    assert_matches_typeddict(
        save_ai_payload,
        SaveAiCheckJournalPayload,
        label="save_ai_check_to_journal",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    for idx, (ws_type, schema, label) in enumerate(_GROWBOX_WIDGET_WS_CONTRACTS, start=100):
        payload = await _call_ws_command(
            hass,
            {"id": idx, "type": ws_type, "growbox": name, "language": "en"},
        )
        assert_matches_typeddict(
            payload,
            schema,
            label=label,
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )

    lung_climate_payload = await _call_ws_command(
        hass,
        {
            "id": 150,
            "type": WS_TYPE_CLIMATE_TARGETS,
            "growbox": name,
            "language": "en",
            "scope": "lung_room",
        },
    )
    assert_matches_typeddict(
        lung_climate_payload,
        ClimateTargetsPayload,
        label="climate_targets(lung_room)",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    guide = await _call_ws_command(
        hass,
        {"id": 151, "type": WS_TYPE_FIELD_GUIDE_CONFIG, "language": "en"},
    )
    assert_matches_typeddict(
        guide,
        FieldGuideConfig,
        label="field_guide_config",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )


async def _validate_secondary_state_ws_contracts(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    name: str,
    coverage: _ContractCoverage,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Exercise irrigation states, camera dark blocks, shared lung room, and opposite literals."""
    coord = entry.runtime_data.coordinator
    now_utc = datetime.now(UTC)

    # 1) Second tent sharing the same Lung Room populates SettingsGroupPayload.shared_tents
    #    and Autoflower genetics populates HarvestReferenceBasis="total_day" & earlier light shift.
    hass.states.async_set("sensor.sib_t", "23.5")
    hass.states.async_set("sensor.sib_h", "55.0")
    sib_entry = make_growbox_entry(
        name="Sibling Tent",
        temp_sensors=("sensor.sib_t",),
        humidity_sensors=("sensor.sib_h",),
        genetics_type="autoflower",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="08:00:00",
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam", "label": "Sib Cam"}],
            CONF_CAMERA_VIEW: "live",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": "sib_grow_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Grow Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                    }
                ),
            }
        ],
    )
    sib_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(sib_entry.entry_id)
    await hass.async_block_till_done()

    sib_coord = sib_entry.runtime_data.coordinator
    sib_coord.stored_state.counters = replace(
        sib_coord.stored_state.counters,
        lights_on_shift=create_lights_on_shift(
            current_time=time(8, 0),
            target_time=time(6, 0),
            max_minutes_per_day=30,
            now_utc=now_utc,
        ),
    )
    await sib_coord.async_request_refresh()
    await hass.async_block_till_done()

    for idx, (ws_type, schema, label, box) in enumerate(
        (
            (WS_TYPE_SETTINGS_CATALOG, SettingsCatalogPayload, "shared.settings_catalog", name),
            (WS_TYPE_RUN_OVERVIEW, RunOverviewPayload, "autoflower.run_overview", "Sibling Tent"),
            (WS_TYPE_LIGHT_CYCLE, LightCyclePayload, "earlier_shift.light_cycle", "Sibling Tent"),
            (WS_TYPE_CAMERA_OVERVIEW, CameraOverviewPayload, "live_view.camera", "Sibling Tent"),
        ),
        start=210,
    ):
        payload = await _call_ws_command(
            hass, {"id": idx, "type": ws_type, "growbox": box, "language": "en"}
        )
        assert_matches_typeddict(
            payload,
            schema,
            label=label,
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )

    # 2) Exercise CameraCaptureBlockReason ("dark_period_flowering" & "dark_period") and
    #    TransitionAction ("on") by advancing frozen UTC time into dark windows.
    assert coord.data is not None and sib_coord.data is not None
    orig_data = coord.data
    freezer.move_to("2026-12-20T23:00:00+00:00")
    for idx, (ws_type, schema, label, box) in enumerate(
        (
            (WS_TYPE_CAMERA_OVERVIEW, CameraOverviewPayload, "dark_flower.camera", name),
            (WS_TYPE_LIGHT_CYCLE, LightCyclePayload, "dark_flower.light_cycle", name),
        ),
        start=220,
    ):
        payload = await _call_ws_command(
            hass, {"id": idx, "type": ws_type, "growbox": box, "language": "en"}
        )
        assert_matches_typeddict(
            payload,
            schema,
            label=label,
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )
    sib_coord.stored_state.active_phase = GrowthPhase.LATE_VEG
    freezer.move_to("2026-12-20T05:00:00+00:00")
    sib_dark_cam = await _call_ws_command(
        hass,
        {"id": 222, "type": WS_TYPE_CAMERA_OVERVIEW, "growbox": "Sibling Tent", "language": "en"},
    )
    assert_matches_typeddict(
        sib_dark_cam,
        CameraOverviewPayload,
        label="dark_veg.camera",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )
    sib_coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    freezer.move_to("2026-12-20T12:00:00+00:00")

    # 3) Exercise IrrigationZonePayload lifecycle fields (pulsing, soaking, locked, interval,
    #    advisor recommendation, budget cap, and watchdog cap).
    zone_id, zone_rt = next(iter(orig_data.irrigation_zones.items()))
    zone_variants = (
        (
            "pulsing_watchdog",
            replace(zone_rt.config, pulse_seconds=60.0, max_pulse_watchdog_seconds=30.0),
            replace(
                zone_rt.result,
                status=IrrigationZoneStatus.PULSING,
                next_transition_utc=now_utc + timedelta(seconds=20),
                advisor_recommendation="Pulse in progress.",
                state=IrrigationZonePersistentState(
                    daily_runtime_seconds=20.0,
                    pulse_started_at=now_utc - timedelta(seconds=10),
                    pulse_target_seconds=30.0,
                    last_completed_watering_at=now_utc - timedelta(hours=3),
                ),
            ),
        ),
        (
            "soaking_budget",
            replace(zone_rt.config, pulse_seconds=20.0, daily_max_seconds=30.0),
            replace(
                zone_rt.result,
                status=IrrigationZoneStatus.SOAKING,
                next_transition_utc=now_utc + timedelta(minutes=25),
                state=IrrigationZonePersistentState(
                    daily_runtime_seconds=25.0,
                    soak_until=now_utc + timedelta(minutes=25),
                    last_completed_watering_at=now_utc - timedelta(minutes=5),
                ),
            ),
        ),
        (
            "locked_interval",
            replace(zone_rt.config, mode=IrrigationMode.INTERVAL, interval_hours=6.0),
            replace(
                zone_rt.result,
                status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                state=IrrigationZonePersistentState(
                    daily_runtime_seconds=180.0,
                    last_completed_watering_at=now_utc - timedelta(hours=2),
                    locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                ),
            ),
        ),
        (
            "idle_interval",
            replace(zone_rt.config, mode=IrrigationMode.INTERVAL, interval_hours=6.0),
            replace(
                zone_rt.result,
                status=IrrigationZoneStatus.IDLE,
                state=IrrigationZonePersistentState(
                    daily_runtime_seconds=20.0,
                    last_completed_watering_at=now_utc - timedelta(hours=2),
                ),
            ),
        ),
    )
    for idx, (variant_label, cfg_override, res_override) in enumerate(zone_variants, start=230):
        patched_zone = replace(zone_rt, config=cfg_override, result=res_override)
        coord.data = replace(orig_data, irrigation_zones={zone_id: patched_zone})
        irr_payload = await _call_ws_command(
            hass,
            {
                "id": idx,
                "type": WS_TYPE_IRRIGATION_OVERVIEW,
                "growbox": name,
                "language": "en",
            },
        )
        assert_matches_typeddict(
            irr_payload,
            IrrigationOverviewPayload,
            label=f"irrigation.{variant_label}",
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )

    # 4) Exercise ActuatorOverviewSensor plausibility fault metadata on a live tent RH probe.
    rh_sensors = entry.data.get(CONF_HUMIDITY_SENSORS, ())
    if rh_sensors:
        coord.data = replace(
            orig_data,
            sensor_plausibility_faults=(
                SensorPlausibilityFault(
                    sensor_id=str(rh_sensors[0]),
                    metric="rh",
                    kind="saturated_rh",
                    zone=ZoneKind.GROWBOX,
                    raw_value=100.0,
                ),
            ),
        )
        plaus_act_payload = await _call_ws_command(
            hass,
            {
                "id": 239,
                "type": WS_TYPE_ACTUATOR_OVERVIEW,
                "growbox": name,
                "language": "en",
            },
        )
        assert_matches_typeddict(
            plaus_act_payload,
            ActuatorOverviewPayload,
            label="actuator_overview.implausible_sensor",
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )
        plaus_settings_payload = await _call_ws_command(
            hass,
            {
                "id": 240,
                "type": WS_TYPE_SETTINGS_CATALOG,
                "growbox": name,
                "language": "en",
            },
        )
        assert_matches_typeddict(
            plaus_settings_payload,
            SettingsCatalogPayload,
            label="settings_catalog.implausible_sensor",
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )
    coord.data = orig_data


async def _validate_drying_and_unavailable_ws_contracts(
    hass: HomeAssistant,
    coverage: _ContractCoverage,
) -> None:
    """Validate drying overview/curing schemas and unavailable-probe ClimateTargetsPayload."""
    hass.states.async_set("sensor.dry_t", "19.0")
    hass.states.async_set("sensor.dry_h", "59.5")
    dry_entry = make_growbox_entry(
        name="Drying Tent",
        temp_sensors=("sensor.dry_t",),
        humidity_sensors=("sensor.dry_h",),
        initial_phase=GrowthPhase.DRYING.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    dry_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(dry_entry.entry_id)
    await hass.async_block_till_done()

    for idx, (ws_type, schema, label) in enumerate(
        (
            (WS_TYPE_GROWBOX_OVERVIEW, GrowboxOverviewPayload, "drying.growbox_overview"),
            (WS_TYPE_CURING_OVERVIEW, CuringOverviewPayload, "drying.curing_overview"),
        ),
        start=250,
    ):
        payload = await _call_ws_command(
            hass,
            {"id": idx, "type": ws_type, "growbox": "Drying Tent", "language": "en"},
        )
        assert_matches_typeddict(
            payload,
            schema,
            label=label,
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )

    # Make drying probe unavailable to exercise ClimateTargetsUnavailable.
    hass.states.async_set("sensor.dry_t", "unavailable")
    await dry_entry.runtime_data.coordinator.async_request_refresh()
    await hass.async_block_till_done()
    unavailable_payload = await _call_ws_command(
        hass,
        {
            "id": 252,
            "type": WS_TYPE_CLIMATE_TARGETS,
            "growbox": "Drying Tent",
            "language": "en",
        },
    )
    assert_matches_typeddict(
        unavailable_payload,
        ClimateTargetsPayload,
        label="drying.climate_targets_unavailable",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )


async def _validate_settings_and_action_ws_contracts(
    hass: HomeAssistant,
    name: str,
    coverage: _ContractCoverage,
) -> None:
    """Validate settings update/export/import, AI photo upload, snooze hint, and dashboard WS."""
    upd_res = await _call_ws_command(
        hass,
        {
            "id": 74,
            "type": WS_TYPE_UPDATE_SETTING,
            "growbox": name,
            "key": "electricity_price_per_kwh",
            "value": 0.38,
            "language": "en",
        },
    )
    assert_matches_typeddict(
        upd_res,
        SettingsUpdateResultPayload,
        label="update_setting",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )
    cal_res = await _call_ws_command(
        hass,
        {
            "id": 740,
            "type": WS_TYPE_SET_SENSOR_CALIBRATION,
            "growbox": name,
            "entity_id": "sensor.h1_top",
            "offset": -2.0,
            "calibrated_at": "2026-06-15",
            "language": "en",
        },
    )
    assert_matches_typeddict(
        cal_res,
        SensorCalibrationUpdatePayload,
        label="set_sensor_calibration",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )
    exp_res = await _call_ws_command(
        hass,
        {
            "id": 75,
            "type": WS_TYPE_EXPORT_SETTINGS,
            "growbox": name,
            "language": "en",
        },
    )
    assert_matches_typeddict(
        exp_res,
        SettingsExportPayload,
        label="export_settings",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )
    imp_res = await _call_ws_command(
        hass,
        {
            "id": 76,
            "type": WS_TYPE_IMPORT_SETTINGS,
            "growbox": name,
            "settings": {"electricity_price_per_kwh": 0.41},
            "dry_run": True,
            "language": "en",
        },
    )
    assert_matches_typeddict(
        imp_res,
        SettingsImportResultPayload,
        label="import_settings",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    reset_res = await _call_ws_command(
        hass,
        {
            "id": 780,
            "type": WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
            "growbox": name,
            "language": "en",
        },
    )
    assert_matches_typeddict(
        reset_res,
        ResetSetupRecommendationsPayload,
        label="reset_setup_recommendations",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    issue_res = await _call_ws_command(
        hass,
        {
            "id": 78,
            "type": WS_TYPE_ISSUE_REPORT,
            "language": "en",
        },
    )
    assert_matches_typeddict(
        issue_res,
        IssueReportPayload,
        label="issue_report",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    upload_payload = await _call_ws_command(
        hass,
        {
            "id": 77,
            "type": WS_TYPE_AI_UPLOAD_PHOTO,
            "data": base64.b64encode(_PNG_1X1).decode("ascii"),
        },
    )
    assert_matches_typeddict(
        upload_payload,
        AiUploadPhotoPayload,
        label="ai_upload_photo",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    snooze_payload = await _call_ws_command(
        hass,
        {
            "id": 79,
            "type": WS_TYPE_SNOOZE_ACTION_HINT,
            "growbox": name,
            "code": "open_window_cool",
            "snooze_minutes": 60,
            "dismiss": False,
        },
    )
    assert_json_wire_safe(snooze_payload, label="snooze_action_hint")
    assert snooze_payload == {"ok": True, "code": "open_window_cool", "dismissed": False}

    dash_payload = await _call_ws_command(
        hass,
        {"id": 80, "type": WS_TYPE_DASHBOARD_CONFIG, "language": "en"},
    )
    assert_json_wire_safe(dash_payload, label="dashboard_config.full")
    assert isinstance(dash_payload, Mapping)
    assert isinstance(dash_payload.get("views"), list) and len(dash_payload["views"]) >= 1

    view_payload = await _call_ws_command(
        hass,
        {
            "id": 81,
            "type": WS_TYPE_DASHBOARD_CONFIG,
            "view": "growbox",
            "growbox": name,
            "language": "en",
        },
    )
    assert_json_wire_safe(view_payload, label="dashboard_config.view")
    assert isinstance(view_payload, Mapping)
    assert isinstance(view_payload.get("sections"), list) and len(view_payload["sections"]) >= 1

    section_payload = await _call_ws_command(
        hass,
        {
            "id": 82,
            "type": WS_TYPE_DASHBOARD_CONFIG,
            "section": "cockpit",
            "growbox": name,
            "column_span": 2,
            "language": "en",
        },
    )
    assert_json_wire_safe(section_payload, label="dashboard_config.section")
    assert isinstance(section_payload, Mapping)
    assert section_payload.get("type") == "grid"
    assert isinstance(section_payload.get("cards"), list) and len(section_payload["cards"]) >= 1


async def _validate_not_found_ws_contracts(
    hass: HomeAssistant,
    coverage: _ContractCoverage,
) -> None:
    """Validate all 13 growbox widget WS commands return typed not-found payloads."""
    for idx, (ws_type, td, label) in enumerate(_GROWBOX_WIDGET_WS_CONTRACTS, start=300):
        nf = await _call_ws_command(
            hass,
            {"id": idx, "type": ws_type, "growbox": "Nonexistent Box", "language": "en"},
        )
        assert nf["found"] is False
        assert_matches_typeddict(
            nf,
            td,
            label=f"{label}(not_found)",
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )


def _assert_full_schema_coverage(coverage: _ContractCoverage) -> None:
    """Assert 100% TypedDict, non-None live field, and closed-domain Literal contract coverage."""
    all_schemas = _all_schema_typeddicts()
    unvisited = sorted(td.__name__ for td in (all_schemas - coverage.typeddicts))
    assert not unvisited, (
        f"{len(unvisited)}/{len(all_schemas)} schema TypedDicts were not validated: {unvisited}"
    )

    missing_non_none: dict[str, list[str]] = {}
    for schema_cls in sorted(all_schemas, key=lambda cls: cls.__name__):
        hints = typing.get_type_hints(schema_cls, include_extras=True)
        seen = coverage.non_none_fields.get(schema_cls, set())
        excluded = _CARD_CONFIG_ONLY_FIELDS.get(schema_cls, frozenset())
        missing = sorted((set(hints) - excluded) - seen)
        if missing:
            missing_non_none[schema_cls.__name__] = missing
    assert not missing_non_none, (
        f"Live WS schema TypedDict fields were never validated non-None: {missing_non_none}"
    )

    missing_literals: dict[str, list[Any]] = {}
    for alias in _EXHAUSTED_LITERAL_ALIASES:
        expected = _literal_values(alias)
        seen_vals = coverage.literal_values.get(alias, set())
        missing = sorted(expected - seen_vals, key=repr)
        if missing:
            missing_literals[alias.__name__] = missing
    assert not missing_literals, (
        f"Exhausted Literal aliases missed values in live WS payloads: {missing_literals}"
    )

    unseen_aliases = sorted(
        alias.__name__
        for alias in (_all_schema_literal_aliases() - _CARD_CONFIG_ONLY_LITERAL_ALIASES)
        if not coverage.literal_values.get(alias)
    )
    assert not unseen_aliases, (
        f"Live schema Literal aliases were never validated with any value: {unseen_aliases}"
    )


async def test_ws_command_registry_and_subscribe_contracts(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """All registered WS commands match specs, and subscribe initial payloads match one-shot."""
    monkeypatch.setattr(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0)
    entry = await create_tent(hass, "Subscribe Contract Tent")
    spec_ws_types = {spec.ws_type for spec in WIDGET_COMMAND_SPECS}
    assert set(_WIDGET_SCHEMA_BY_WS_TYPE) == spec_ws_types, (
        "Contract table drift vs WIDGET_COMMAND_SPECS"
    )

    expected_registered = (
        spec_ws_types
        | {spec.subscribe_type for spec in WIDGET_COMMAND_SPECS if spec.subscribe_type is not None}
        | _CUSTOM_WS_TYPES
    )
    actual_registered = {
        ws_type
        for ws_type in hass.data["websocket_api"]
        if isinstance(ws_type, str) and ws_type.startswith("kraut_control/")
    }
    assert actual_registered == expected_registered, (
        "Registered kraut_control/* WS commands drifted from contract suite"
    )

    coverage = _ContractCoverage()
    for idx, spec in enumerate(WIDGET_COMMAND_SPECS, start=400):
        if spec.subscribe_type is None:
            continue
        schema, label = _WIDGET_SCHEMA_BY_WS_TYPE[spec.ws_type]
        oneshot = await _call_ws_command(
            hass,
            {
                "id": idx,
                "type": spec.ws_type,
                "growbox": entry.title,
                "language": "en",
            },
        )
        assert_matches_typeddict(
            oneshot,
            schema,
            label=f"oneshot.{label}",
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )
        initial = await _subscribe_ws_initial_payload(
            hass,
            {
                "id": idx + 100,
                "type": spec.subscribe_type,
                "growbox": entry.title,
                "language": "en",
            },
        )
        assert_matches_typeddict(
            initial,
            schema,
            label=f"subscribe.{label}",
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )
        assert _without_volatile_clock(initial) == _without_volatile_clock(oneshot), (
            f"One-shot vs subscribe initial parity drift for {spec.ws_type}"
        )

    # Verify a live coalesced push after state change still matches its schema and wire safety.
    handler, schema_fn = hass.data["websocket_api"][
        next(
            spec.subscribe_type
            for spec in WIDGET_COMMAND_SPECS
            if spec.ws_type == WS_TYPE_GROWBOX_OVERVIEW and spec.subscribe_type is not None
        )
    ]
    conn = FakeWsConnection(is_admin=True, user_id="push-user")
    handler(
        hass,
        as_ws_conn(conn),
        schema_fn(
            {
                "id": 999,
                "type": "kraut_control/subscribe_growbox_overview",
                "growbox": entry.title,
                "language": "en",
            }
        ),
    )
    try:
        await conn.wait_for_messages(1)
        hass.states.async_set("sensor.t1", "25.8")
        await entry.runtime_data.coordinator.async_refresh()
        async_notify_frontend_update(hass, entry_id=entry.entry_id)
        await conn.wait_for_messages(2)
        await hass.async_block_till_done(wait_background_tasks=True)
    finally:
        unsub = conn.subscriptions.pop(999, None)
        if unsub is not None:
            unsub()
    assert_matches_typeddict(
        conn.messages[-1]["event"],
        GrowboxOverviewPayload,
        label="subscribe.push.growbox_overview",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    assert {
        _WIDGET_SCHEMA_BY_WS_TYPE[spec.ws_type][0]
        for spec in WIDGET_COMMAND_SPECS
        if spec.subscribe_type is not None
    } <= coverage.typeddicts


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_live_ws_primary_widgets_and_field_guide_contracts(hass: HomeAssistant) -> None:
    """Primary widget WS commands, AI check save, and field guide conform to typed schemas."""
    entry, name = await _setup_rich_contract_tent(hass)
    await _seed_rich_contract_state(hass, entry)
    coverage = _ContractCoverage()
    await _validate_primary_and_ai_ws_contracts(hass, name, coverage)
    assert {
        GrowboxOverviewPayload,
        SaveAiCheckJournalPayload,
        FieldGuideConfig,
    } <= coverage.typeddicts


async def test_live_ws_drying_unavailable_and_not_found_contracts(hass: HomeAssistant) -> None:
    """Drying, unavailable-probe, and not-found responses conform to typed schemas."""
    coverage = _ContractCoverage()
    await _validate_drying_and_unavailable_ws_contracts(hass, coverage)
    await _validate_not_found_ws_contracts(hass, coverage)
    assert {GrowboxOverviewPayload, CuringOverviewPayload, ClimateTargetsPayload} <= (
        coverage.typeddicts
    )


async def test_live_ws_settings_upload_and_action_contracts(hass: HomeAssistant) -> None:
    """Settings mutations, photo upload, snooze hint, and dashboard config conform to schemas."""
    entry, name = await _setup_rich_contract_tent(hass)
    await _seed_rich_contract_state(hass, entry)
    coverage = _ContractCoverage()
    await _validate_settings_and_action_ws_contracts(hass, name, coverage)
    assert {
        SettingsUpdateResultPayload,
        SettingsExportPayload,
        SettingsImportResultPayload,
        AiUploadPhotoPayload,
    } <= coverage.typeddicts


async def _validate_fire_shutdown_ws_contracts(
    hass: HomeAssistant,
    coverage: _ContractCoverage,
) -> None:
    """Validate fire_shutdown banner and acknowledge_fire_shutdown WS contracts."""
    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("light.led", "on")
    hass.states.async_set("binary_sensor.fire_contract_smoke", "off")
    fire_entry = make_growbox_entry(
        name="Fire Contract Tent",
        grow_light="light.led",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.fire_contract_smoke"]},
    )
    fire_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(fire_entry.entry_id)
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.fire_contract_smoke", "on")
    await fire_entry.runtime_data.coordinator.async_refresh()

    for idx, (ws_type, td, label) in enumerate(
        (
            (WS_TYPE_STATUS_TELEMETRY, StatusTelemetryPayload, "fire.status_telemetry"),
            (WS_TYPE_GROWBOX_OVERVIEW, GrowboxOverviewPayload, "fire.growbox_overview"),
        ),
        start=360,
    ):
        payload = await _call_ws_command(
            hass,
            {"id": idx, "type": ws_type, "growbox": "Fire Contract Tent", "language": "en"},
        )
        assert payload.get("fire_shutdown", {}).get("active") is True
        assert_matches_typeddict(
            payload,
            td,
            label=label,
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )

    hass.states.async_set("binary_sensor.fire_contract_smoke", "off")
    await fire_entry.runtime_data.coordinator.async_refresh()
    ack_payload = await _call_ws_command(
        hass,
        {
            "id": 362,
            "type": WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
            "entry_id": fire_entry.entry_id,
            "allow_unavailable": False,
            "language": "en",
        },
    )
    assert ack_payload == {"acknowledged": True}
    assert_matches_typeddict(
        ack_payload,
        AcknowledgeFireShutdownPayload,
        label="acknowledge_fire_shutdown",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )


async def _validate_unified_wiring_ws_contracts(
    hass: HomeAssistant,
    coverage: _ContractCoverage,
) -> None:
    """Validate cross-device actuator overview fields and ambiguous wiring summaries."""
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    ext_entry = MockConfigEntry(domain="external_hw", title="External HW")
    ext_entry.add_to_hass(hass)

    dev_ctrl = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("external_hw", "ws_uis_controller")},
        name="WS UIS Controller",
    )
    dev_plug = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("external_hw", "ws_smart_plug")},
        name="WS Smart Plug",
    )
    dev_ambig = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("external_hw", "ws_ambig_hub")},
        name="WS Ambig Hub",
    )

    ent_reg.async_get_or_create(
        "number",
        "external_hw",
        "ws_circ_speed",
        suggested_object_id="ws_circ_speed",
        device_id=dev_ctrl.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "external_hw",
        "ws_circ_mode",
        suggested_object_id="ws_circ_mode",
        device_id=dev_ctrl.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "external_hw",
        "ws_circ_plug",
        suggested_object_id="ws_circ_plug",
        device_id=dev_plug.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "external_hw",
        "ws_circ_power",
        suggested_object_id="ws_circ_power",
        device_id=dev_plug.id,
        original_device_class="power",
        unit_of_measurement="W",
    )
    ent_reg.async_get_or_create(
        "number",
        "external_hw",
        "ws_ambig_a",
        suggested_object_id="ws_ambig_a",
        device_id=dev_ambig.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "external_hw",
        "ws_ambig_b",
        suggested_object_id="ws_ambig_b",
        device_id=dev_ambig.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "external_hw",
        "ws_ambig_mode",
        suggested_object_id="ws_ambig_mode",
        device_id=dev_ambig.id,
    )

    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("number.ws_circ_speed", "5", {"min": 0, "max": 10})
    hass.states.async_set(
        "select.ws_circ_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )
    hass.states.async_set("switch.ws_circ_plug", "on")
    hass.states.async_set("sensor.ws_circ_power", "18.5", {"unit_of_measurement": "W"})
    hass.states.async_set("number.ws_ambig_a", "4", {"min": 0, "max": 10})
    hass.states.async_set("number.ws_ambig_b", "4", {"min": 0, "max": 10})
    hass.states.async_set(
        "select.ws_ambig_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )

    wiring_entry = make_growbox_entry(
        name="Unified Wiring Contract Tent",
        circulation_fans=(
            "number.ws_circ_speed",
            "number.ws_ambig_a",
            "number.ws_ambig_b",
            "select.ws_ambig_mode",
        ),
        subentries_data=[
            {
                "subentry_id": "sub_ws_wiring",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Unified Clip Fan",
                "unique_id": "device_binding:number_ws_circ_speed",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "number.ws_circ_speed",
                        CONF_BINDING_NAME: "Unified Clip Fan",
                        CONF_BINDING_MODE_SELECT: "select.ws_circ_mode",
                        CONF_BINDING_POWER_SWITCH: "switch.ws_circ_plug",
                    }
                ),
            }
        ],
    )
    wiring_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(wiring_entry.entry_id)
    await hass.async_block_till_done()

    act_payload = await _call_ws_command(
        hass,
        {
            "id": 370,
            "type": WS_TYPE_ACTUATOR_OVERVIEW,
            "growbox": "Unified Wiring Contract Tent",
            "language": "en",
        },
    )
    assert_matches_typeddict(
        act_payload,
        ActuatorOverviewPayload,
        label="unified_wiring.actuator_overview",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    settings_payload = await _call_ws_command(
        hass,
        {
            "id": 371,
            "type": WS_TYPE_SETTINGS_CATALOG,
            "growbox": "Unified Wiring Contract Tent",
            "language": "en",
        },
    )
    assert_matches_typeddict(
        settings_payload,
        SettingsCatalogPayload,
        label="unified_wiring.settings_catalog",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )


async def _validate_heat_wave_ws_contracts(
    hass: HomeAssistant,
    coverage: _ContractCoverage,
) -> None:
    """Validate heat-wave action hints and omission of unused WS advisory fields."""
    hass.states.async_set("sensor.hw_tent_t", "24.5")
    hass.states.async_set("sensor.hw_tent_h", "52.0")
    hass.states.async_set("sensor.hw_room_t", "22.5")
    hass.states.async_set("sensor.hw_room_h", "50.0")
    hass.states.async_set("light.hw_led", "on")
    hass.states.async_set(
        "weather.hw_forecast",
        "sunny",
        {
            "temperature": 29.0,
            "humidity": 42,
            "temperature_unit": "°C",
            "supported_features": int(WeatherEntityFeature.FORECAST_DAILY),
        },
    )

    async def _handle_get_forecasts(call: ServiceCall) -> dict[str, Any]:
        del call
        return {
            "weather.hw_forecast": {
                "forecast": [
                    {"datetime": "2026-12-21T12:00:00+00:00", "temperature": 33.5, "templow": 20.0},
                    {"datetime": "2026-12-22T12:00:00+00:00", "temperature": 35.0, "templow": 21.0},
                ]
            }
        }

    hass.services.async_register(
        "weather",
        "get_forecasts",
        _handle_get_forecasts,
        supports_response=SupportsResponse.ONLY,
    )

    hw_entry = make_growbox_entry(
        name="Heat Wave Contract Tent",
        temp_sensors=["sensor.hw_tent_t"],
        humidity_sensors=["sensor.hw_tent_h"],
        grow_light="light.hw_led",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        options={CONF_OUTDOOR_WEATHER_ENTITY: "weather.hw_forecast"},
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "HW Lung Room",
                "data": {
                    CONF_ROOM_NAME: "HW Lung Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.hw_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.hw_room_h"],
                },
            }
        ],
    )
    hw_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(hw_entry.entry_id)
    await hass.async_block_till_done()

    for idx, (ws_type, td, label) in enumerate(
        (
            (WS_TYPE_GROWBOX_OVERVIEW, GrowboxOverviewPayload, "heat_wave.growbox_overview"),
            (WS_TYPE_STATUS_TELEMETRY, StatusTelemetryPayload, "heat_wave.status_telemetry"),
        ),
        start=380,
    ):
        payload = await _call_ws_command(
            hass,
            {"id": idx, "type": ws_type, "growbox": "Heat Wave Contract Tent", "language": "en"},
        )
        if ws_type == WS_TYPE_GROWBOX_OVERVIEW:
            assert "heat_wave_advisory" not in payload.get("status", {})
            hint_codes = {h["code"] for h in payload.get("status", {}).get("action_hints", ())}
            assert "prepare_heat_wave" in hint_codes
        else:
            assert "heat_wave_advisory" not in payload
        assert_matches_typeddict(
            payload,
            td,
            label=label,
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )


async def _validate_mother_and_cuttings_ws_contracts(
    hass: HomeAssistant,
    primary_entry: Any,
    primary_name: str,
    coverage: _ContractCoverage,
) -> None:
    """Validate RunMotherOption, rolling_30d forecast, cuttings_count, and lineage contracts."""
    hass.states.async_set("sensor.mother_t", "24.5")
    hass.states.async_set("sensor.mother_h", "62.0")
    hass.states.async_set("sensor.mother_power", "120.0")
    mother_entry = make_growbox_entry(
        name="Mother Contract Tent",
        temp_sensors=["sensor.mother_t"],
        humidity_sensors=["sensor.mother_h"],
        initial_phase=GrowthPhase.EARLY_VEG.value,
        options={CONF_POWER_SENSOR: "sensor.mother_power"},
    )
    mother_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(mother_entry.entry_id)
    await hass.async_block_till_done()

    mother_coord = mother_entry.runtime_data.coordinator
    await mother_coord.async_start_new_run(
        run_type="mother",
        cultivar="Mother Haze",
        run_name="Mother #1",
    )
    # Seed > 24 h elapsed energy so rolling_30d forecast is live on the mother tent.
    mother_coord.stored_state.counters = replace(
        mother_coord.stored_state.counters,
        run_started_at=datetime.now(UTC) - timedelta(days=5),
        energy=replace(
            mother_coord.stored_state.counters.energy,
            energy_kwh_current_run=12.5,
            lifetime_energy_kwh=12.5,
        ),
    )
    await mother_coord.async_refresh()
    await mother_coord.async_add_journal_entry(
        title="Cuttings taken",
        cuttings_count=12,
    )

    # Link primary tent to the mother tent so lineage fields validate non-None on both widgets.
    primary_coord = primary_entry.runtime_data.coordinator
    await primary_coord.async_update_run_metadata(source_mother_entry_id=mother_entry.entry_id)

    primary_overview = await _call_ws_command(
        hass,
        {"id": 390, "type": WS_TYPE_RUN_OVERVIEW, "growbox": primary_name, "language": "en"},
    )
    assert primary_overview.get("available_mothers")
    assert primary_overview.get("source_mother_entry_id") == mother_entry.entry_id
    assert_matches_typeddict(
        primary_overview,
        RunOverviewPayload,
        label="mother.primary_run_overview",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    primary_journal = await _call_ws_command(
        hass,
        {"id": 391, "type": WS_TYPE_JOURNAL, "growbox": primary_name, "language": "en"},
    )
    assert primary_journal["selected_run"].get("source_mother_entry_id") == mother_entry.entry_id
    assert_matches_typeddict(
        primary_journal,
        JournalPayload,
        label="mother.primary_journal",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    mother_overview = await _call_ws_command(
        hass,
        {
            "id": 392,
            "type": WS_TYPE_RUN_OVERVIEW,
            "growbox": "Mother Contract Tent",
            "language": "en",
        },
    )
    assert mother_overview["run_type"] == "mother"
    assert mother_overview["total_cuttings_taken"] == 12
    assert mother_overview["energy"]["forecast_method"] == "rolling_30d"
    assert_matches_typeddict(
        mother_overview,
        RunOverviewPayload,
        label="mother.run_overview",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    mother_journal = await _call_ws_command(
        hass,
        {"id": 393, "type": WS_TYPE_JOURNAL, "growbox": "Mother Contract Tent", "language": "en"},
    )
    assert mother_journal["selected_run"]["run_type"] == "mother"
    assert mother_journal["selected_run"]["total_cuttings_taken"] == 12
    assert_matches_typeddict(
        mother_journal,
        JournalPayload,
        label="mother.journal",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )

    mother_growbox_overview = await _call_ws_command(
        hass,
        {
            "id": 394,
            "type": WS_TYPE_GROWBOX_OVERVIEW,
            "growbox": "Mother Contract Tent",
            "language": "en",
        },
    )
    assert mother_growbox_overview["run_type"] == "mother"
    assert_matches_typeddict(
        mother_growbox_overview,
        GrowboxOverviewPayload,
        label="mother.growbox_overview",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )


async def _validate_activity_history_ws_contracts(
    hass: HomeAssistant,
    entry: Any,
    name: str,
    coverage: _ContractCoverage,
) -> None:
    """Validate activity_history one-shot & subscribe payloads across all categories and tones."""
    from custom_components.kraut_control.activity_log import (
        async_fire_activity_event,
        resolve_device_and_status_entity,
    )

    coord = entry.runtime_data.coordinator
    tent_dev_id, tent_status_eid = resolve_device_and_status_entity(
        hass,
        entry_id=entry.entry_id,
        status_key="status",
    )
    lung_sub = coord.lung_room_subentry
    assert lung_sub is not None
    lr_dev_id, lr_status_eid = resolve_device_and_status_entity(
        hass,
        entry_id=entry.entry_id,
        status_key="lung_room_status",
        subentry_id=lung_sub.subentry_id,
    )

    # Seed events spanning all 4 categories and all 4 marker tones on tent + lung room.
    seed_events: tuple[dict[str, Any], ...] = (
        {
            "name": name,
            "kind": "safety",
            "reason_key": "water_leak_detected",
            "entity_id": tent_status_eid,
            "device_id": tent_dev_id,
            "priority": "P0",
        },
        {
            "name": lung_sub.title,
            "kind": "safety",
            "reason_key": "lung_room_mold_ceiling",
            "entity_id": lr_status_eid,
            "device_id": lr_dev_id,
            "priority": "P1",
        },
        {
            "name": name,
            "kind": "actuator",
            "reason_key": "pre_dark_purge",
            "entity_id": tent_status_eid,
            "device_id": tent_dev_id,
            "role": ActuatorRole.EXHAUST_FAN.value,
            "target_entity_id": "fan.exhaust",
            "from_state": 30,
            "to_state": 75,
            "priority": "P2",
        },
        {
            "name": name,
            "kind": "actuator",
            "reason_key": "active_irrigation_pulse",
            "entity_id": tent_status_eid,
            "device_id": tent_dev_id,
            "role": ActuatorRole.IRRIGATION_VALVE.value,
            "target_entity_id": "switch.pump",
            "from_state": "off",
            "to_state": "on",
            "priority": "P3",
        },
        {
            "name": name,
            "kind": "phase_change",
            "reason_key": "phase_change",
            "entity_id": tent_status_eid,
            "device_id": tent_dev_id,
            "from_state": GrowthPhase.EARLY_VEG.value,
            "to_state": GrowthPhase.EARLY_FLOWER.value,
            "manual": True,
        },
    )
    for ev_kwargs in seed_events:
        async_fire_activity_event(hass, entry_id=entry.entry_id, **ev_kwargs)

    queries: tuple[tuple[int, dict[str, Any], str], ...] = (
        (
            395,
            {
                "type": WS_TYPE_ACTIVITY_HISTORY,
                "scope": "all",
                "range": "24h",
                "language": "en",
            },
            "activity_history.all",
        ),
        (
            396,
            {
                "type": WS_TYPE_ACTIVITY_HISTORY,
                "scope": "growbox",
                "growbox": name,
                "range": "6h",
                "include_linked_lung_room": True,
                "language": "en",
            },
            "activity_history.growbox",
        ),
        (
            397,
            {
                "type": WS_TYPE_ACTIVITY_HISTORY,
                "scope": "lung_room",
                "growbox": name,
                "range": "7d",
                "language": "en",
            },
            "activity_history.lung_room",
        ),
        (
            398,
            {
                "type": WS_TYPE_ACTIVITY_HISTORY,
                "scope": "all",
                "range": "24h",
                "markers_only": True,
                "language": "en",
            },
            "activity_history.markers",
        ),
        (
            399,
            {
                "type": WS_TYPE_ACTIVITY_HISTORY,
                "scope": "growbox",
                "growbox": "Nonexistent Activity Tent",
                "range": "24h",
                "language": "en",
            },
            "activity_history.not_found",
        ),
    )
    for msg_id, msg, label in queries:
        payload = await _call_ws_command(hass, {"id": msg_id, **msg})
        assert_matches_typeddict(
            payload,
            ActivityHistoryPayload,
            label=label,
            coverage=coverage,
            forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
        )

    sub_initial = await _subscribe_ws_initial_payload(
        hass,
        {
            "id": 400,
            "type": WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
            "scope": "growbox",
            "growbox": name,
            "range": "6h",
            "include_linked_lung_room": True,
            "language": "en",
        },
    )
    assert_matches_typeddict(
        sub_initial,
        ActivityHistoryPayload,
        label="activity_history.subscribe_initial",
        coverage=coverage,
        forbid_secrets=_CONTRACT_FORBIDDEN_SECRETS,
    )


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_live_ws_builders_cover_all_schema_typeddicts(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Live WS commands must cover 100% of schema TypedDicts, live non-None fields, & Literals."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-12-20T12:00:00+00:00")
    coverage = _ContractCoverage()
    entry, name = await _setup_rich_contract_tent(hass)
    await _seed_rich_contract_state(hass, entry)

    await _validate_primary_and_ai_ws_contracts(hass, name, coverage)
    await _validate_secondary_state_ws_contracts(hass, entry, name, coverage, freezer)
    await _validate_drying_and_unavailable_ws_contracts(hass, coverage)
    await _validate_settings_and_action_ws_contracts(hass, name, coverage)
    await _validate_fire_shutdown_ws_contracts(hass, coverage)
    await _validate_unified_wiring_ws_contracts(hass, coverage)
    await _validate_heat_wave_ws_contracts(hass, coverage)
    await _validate_mother_and_cuttings_ws_contracts(hass, entry, name, coverage)
    await _validate_activity_history_ws_contracts(hass, entry, name, coverage)
    await _validate_not_found_ws_contracts(hass, coverage)

    _assert_full_schema_coverage(coverage)
