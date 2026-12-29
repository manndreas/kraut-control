"""Contract tests verifying Python WS handlers & payload builders match schemas and generated TS."""

from __future__ import annotations

import base64
import inspect
import math
import typing
from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Final, Literal, NotRequired, ReadOnly, Required, TypedDict, cast

import pytest
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_CAMERA_VIEW,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_HUMIDITY_SENSORS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_PH_SENSOR,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    JOURNAL_TAG_TRICHOME_CHECK,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MAX_EXHAUST_PCT,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    GrowthPhase,
    LimitInfo,
    PriorityTier,
    SensorPlacement,
    create_lights_on_shift,
)
from custom_components.kraut_control.engine.models import (
    ActionHint,
    LimitedActuatorSummary,
    UnmetDemandCounters,
)
from custom_components.kraut_control.frontend import schemas as ws_schemas
from custom_components.kraut_control.frontend.const import (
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
    WS_TYPE_RUN_OVERVIEW,
    WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_SNOOZE_ACTION_HINT,
    WS_TYPE_STATUS_TELEMETRY,
    WS_TYPE_UPDATE_SETTING,
)
from custom_components.kraut_control.frontend.schemas import (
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
    RunOverviewPayload,
    SaveAiCheckJournalPayload,
    SettingsCatalogPayload,
    SettingsExportPayload,
    SettingsImportResultPayload,
    SettingsUpdateResultPayload,
    StatusTelemetryPayload,
)
from custom_components.kraut_control.frontend.ws_api import WIDGET_COMMAND_SPECS
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
from tools import generate_ws_types as ws_gen
from tools.generate_ws_types import OUTPUT_PATH, generate_ts_source

from ._helpers import FakeWsConnection, assert_matches_typeddict, create_tent, make_growbox_entry

_PNG_1X1: Final[bytes] = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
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
        WS_TYPE_EXPORT_SETTINGS,
        WS_TYPE_IMPORT_SETTINGS,
        WS_TYPE_ISSUE_REPORT,
    }
)


class _SampleNested(TypedDict):
    flag: bool
    count: int
    ratio: float
    kind: Literal["a", "b"]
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


def _as_ws_conn(conn: FakeWsConnection) -> websocket_api.ActiveConnection:
    """Adapt ``FakeWsConnection`` to HA's ``ActiveConnection`` for strict mypy checks."""
    return cast(websocket_api.ActiveConnection, conn)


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
    handler(hass, _as_ws_conn(conn), schema(dict(msg)))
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
    handler(hass, _as_ws_conn(conn), schema(dict(msg)))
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


def test_recursive_typeddict_validator_rejects_type_violations() -> None:
    """Ensure the recursive validator enforces primitive, Sequence, ReadOnly, and structural rules."""
    visited: set[type[Any]] = set()
    # ReadOnly[NotRequired[str]] omitted and Sequence[int] passed as tuple both succeed.
    assert_matches_typeddict(
        _valid_sample_outer(),
        _SampleOuter,
        label="valid_omitted_readonly_opt",
        visited=visited,
    )
    assert visited == {_SampleOuter, _SampleNested}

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
    )

    # Reject int where bool is required
    with pytest.raises(AssertionError, match="expected bool"):
        assert_matches_typeddict(
            _valid_sample_outer(
                items=[{"flag": 1, "count": 2, "ratio": 1.0, "kind": "a"}],
            ),
            _SampleOuter,
            label="int_as_bool",
        )
    # Reject bool where int is required
    with pytest.raises(AssertionError, match="expected int"):
        assert_matches_typeddict(
            _valid_sample_outer(
                items=[{"flag": True, "count": True, "ratio": 1.0, "kind": "a"}],
            ),
            _SampleOuter,
            label="bool_as_int",
        )
    # Reject bool where float is required
    with pytest.raises(AssertionError, match="expected float"):
        assert_matches_typeddict(
            _valid_sample_outer(
                items=[{"flag": True, "count": 1, "ratio": False, "kind": "a"}],
            ),
            _SampleOuter,
            label="bool_as_float",
        )
    # Reject non-finite floats (NaN, +Inf, -Inf) where float is required
    for bad_float, bad_label in (
        (math.nan, "nan_as_float"),
        (math.inf, "pos_inf_as_float"),
        (-math.inf, "neg_inf_as_float"),
    ):
        with pytest.raises(AssertionError, match="finite"):
            assert_matches_typeddict(
                _valid_sample_outer(
                    items=[{"flag": True, "count": 1, "ratio": bad_float, "kind": "a"}],
                ),
                _SampleOuter,
                label=bad_label,
            )
    # Reject invalid Literal value
    with pytest.raises(AssertionError, match="Literal"):
        assert_matches_typeddict(
            _valid_sample_outer(
                items=[{"flag": True, "count": 1, "ratio": 1.5, "kind": "c"}],
            ),
            _SampleOuter,
            label="bad_literal",
        )
    # Reject str/bytes/bytearray and wrong element types for Sequence[int]
    for bad_seq in ("123", b"123", bytearray(b"123")):
        with pytest.raises(AssertionError, match="expected Sequence"):
            assert_matches_typeddict(
                _valid_sample_outer(seq=bad_seq),
                _SampleOuter,
                label="str_bytes_as_sequence",
            )
    with pytest.raises(AssertionError, match="expected int"):
        assert_matches_typeddict(
            _valid_sample_outer(seq=[1, True]),
            _SampleOuter,
            label="bool_in_int_sequence",
        )
    # Reject wrong value type on ReadOnly[NotRequired[str]] when key is present
    with pytest.raises(AssertionError, match="expected str"):
        assert_matches_typeddict(
            _valid_sample_outer(
                items=[{"flag": True, "count": 1, "ratio": 1.5, "kind": "a", "note": 123}],
            ),
            _SampleOuter,
            label="bad_readonly_not_required_value",
        )
    # Enforce ReadOnly[Required[T]] and ReadOnly[NotRequired[T]] on total=False TypedDicts
    assert_matches_typeddict({"req": "ok"}, _SamplePartial, label="partial_valid_min")
    assert_matches_typeddict({"req": "ok", "opt": 7}, _SamplePartial, label="partial_valid_full")
    with pytest.raises(AssertionError, match="missing required keys"):
        assert_matches_typeddict({}, _SamplePartial, label="partial_missing_readonly_required")
    with pytest.raises(AssertionError, match="expected int"):
        assert_matches_typeddict(
            {"req": "ok", "opt": "not_an_int"},
            _SamplePartial,
            label="partial_bad_readonly_not_required",
        )
    # Reject missing required keys, undeclared extra keys, and wrong tuple length
    missing_extra = _valid_sample_outer()
    del missing_extra["extra"]
    with pytest.raises(AssertionError, match="missing required keys"):
        assert_matches_typeddict(missing_extra, _SampleOuter, label="missing_key")
    with pytest.raises(AssertionError, match="undeclared extra keys"):
        assert_matches_typeddict(
            _valid_sample_outer(unexpected=1),
            _SampleOuter,
            label="extra_key",
        )
    with pytest.raises(AssertionError, match="expected tuple of length 2"):
        assert_matches_typeddict(
            _valid_sample_outer(pair=[1.0]),
            _SampleOuter,
            label="short_tuple",
        )


def test_generated_ws_types_are_in_sync(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Generated ``frontend/src/generated/ws_types.ts`` must match ``frontend/schemas/`` byte-for-byte."""
    expected = generate_ts_source()
    actual = OUTPUT_PATH.read_text(encoding="utf-8")
    assert actual == expected, (
        "frontend/src/generated/ws_types.ts is out of sync with frontend/schemas/ — run `make ws-types`"
    )
    assert ws_gen.main(["--check"]) == 0
    # Verify --check returns non-zero when output drifts without mutating the file
    stale_out = tmp_path / "ws_types.ts"
    stale_out.write_text("// stale\n", encoding="utf-8")
    monkeypatch.setattr(ws_gen, "OUTPUT_PATH", stale_out)
    monkeypatch.setattr(ws_gen, "REPO_ROOT", tmp_path)
    assert ws_gen.main(["--check"]) == 1
    assert stale_out.read_text(encoding="utf-8") == "// stale\n"

    # Ensure frontend/schemas/ exposes clean runtime type hints for every exported TypedDict
    all_schemas = _all_schema_typeddicts()
    assert all_schemas, "Expected TypedDict schemas exported from frontend.schemas"
    for td in all_schemas:
        hints = typing.get_type_hints(td, include_extras=True)
        assert hints, f"Expected annotations on {td.__name__}"


def _all_schema_typeddicts() -> set[type[Any]]:
    """Return every TypedDict class exported by ``frontend.schemas``."""
    return {obj for _, obj in inspect.getmembers(ws_schemas) if typing.is_typeddict(obj)}


async def _setup_rich_contract_tent(hass: HomeAssistant) -> tuple[ConfigEntry[Any], str]:
    """Create a flowering tent with dual probes, camera, lung room, irrigation, and curing jar."""
    hass.states.async_set("sensor.t1_top", "26.4")
    hass.states.async_set("sensor.t1_low", "22.0")
    hass.states.async_set("sensor.h1_top", "50.0")
    hass.states.async_set("sensor.h1_low", "58.0")
    hass.states.async_set("sensor.room_t", "20.5")
    hass.states.async_set("sensor.room_h", "48.0")
    hass.states.async_set("switch.room_dehum", "off")
    hass.states.async_set("sensor.vwc_z1", "44.0")
    hass.states.async_set("sensor.res_ec", "1.6")
    hass.states.async_set("sensor.res_ph", "5.9")
    hass.states.async_set("sensor.res_temp", "19.5")
    hass.states.async_set("switch.pump_z1", "off")
    hass.states.async_set("valve.z1", "closed")
    hass.states.async_set("sensor.jar_h", "65.5")
    hass.states.async_set("sensor.jar_t", "19.2")
    hass.states.async_set("camera.tent_cam", "idle")
    hass.states.async_set("light.led", "on", {"brightness": 204})
    hass.states.async_set("sensor.power_w", "250.0")
    hass.states.async_set("humidifier.hum", "off")
    hass.states.async_set("number.uis_speed", "4", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_mode", "VPD")

    entry = await create_tent(hass, "Contract Tent", with_uis=True)
    name = entry.title

    # Upgrade entry data & options with multi-probe placements, camera, deviation offset & price.
    hass.config_entries.async_update_entry(
        entry,
        data={
            **entry.data,
            CONF_TEMP_SENSORS: ["sensor.t1_top", "sensor.t1_low"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1_top", "sensor.h1_low"],
        },
        options={
            **entry.options,
            CONF_SENSOR_PLACEMENTS: {
                "sensor.t1_top": SensorPlacement.CANOPY.value,
                "sensor.t1_low": SensorPlacement.LOWER.value,
                "sensor.h1_top": SensorPlacement.CANOPY.value,
                "sensor.h1_low": SensorPlacement.LOWER.value,
            },
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam", "label": "Canopy Cam"}],
            CONF_CAMERA_VIEW: "auto",
            CONF_AI_TASK_ENTITY: "ai_task.demo",
            OPT_DAY_TEMP_OFFSET_C: 1.5,
            OPT_MAX_EXHAUST_PCT: 55.0,
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.35,
        },
    )
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    # Add lung room, irrigation zone, and curing container subentries via real subentry flows.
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
    await hass.async_block_till_done()
    return entry, name


async def _seed_rich_contract_state(hass: HomeAssistant, entry: ConfigEntry[Any]) -> None:
    """Seed phase plan, journal snapshots, energy, light shift, limits, and action hints."""
    coord = entry.runtime_data.coordinator
    now_utc = datetime.now(UTC)

    await coord.async_set_phase_plan(phase_days={"early_flower": 35, "late_flower": 14})
    await coord.async_add_journal_entry(
        text="80% cloudy trichomes",
        tags=(JOURNAL_TAG_TRICHOME_CHECK,),
        trichome_clear_pct=10,
        trichome_cloudy_pct=80,
        trichome_amber_pct=10,
    )
    snap_old = RunJournalEntry(
        entry_id="snap-old",
        timestamp_utc=now_utc - timedelta(days=5),
        run_day=10,
        phase="early_flower",
        phase_day=10,
        tags=("snapshot",),
        text="Stacking nicely",
        starred=True,
        canopy_temp_c=24.2,
        canopy_rh_pct=50.5,
        leaf_vpd_kpa=1.22,
        media=(
            JournalMedia(
                file_path="snapshots/contract_tent/run-001/day010.jpg",
                captured_at=now_utc - timedelta(days=5),
                slot_key="2026-12-15:solar_noon",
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
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        carbon_filter_wear_hours=7800.0,
        lights_on_shift=create_lights_on_shift(
            current_time=coord.controller_config().lights_on_time,
            target_time=(datetime(2026, 1, 1, 8, 0)).time(),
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

    # Attach an active limit & action hint to coord.data.result so Overview & Actuator limit schemas validate.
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
    has_exhaust_cmd = any(c.role is ActuatorRole.EXHAUST_FAN for c in base_cmds)
    patched_cmds = tuple(
        replace(c, limit=sample_limit) if c.role is ActuatorRole.EXHAUST_FAN else c
        for c in base_cmds
    )
    if not has_exhaust_cmd:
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
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            commands=patched_cmds,
            planned_commands=patched_cmds,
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
            ),
        ),
    )


async def _validate_primary_and_ai_ws_contracts(
    hass: HomeAssistant,
    name: str,
    visited: set[type[Any]],
) -> None:
    """Validate SaveAiCheckJournalPayload, all 13 growbox widget WS commands, and FieldGuideConfig."""
    save_ai_payload = await _call_ws_command(
        hass,
        {
            "id": 78,
            "type": WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
            "growbox": name,
            "text": "Canopy climate looks balanced",
            "body": "Detailed AI check notes.",
            "ai_metadata": {
                "source": "ai",
                "ai_task_entity": "ai_task.demo",
                "language": "en",
                "focus": "climate",
                "included_sections": ["climate", "light"],
                "camera_attached": False,
                "user_photos_attached": 0,
                "turn_count": 1,
            },
        },
    )
    assert_matches_typeddict(
        save_ai_payload,
        SaveAiCheckJournalPayload,
        label="save_ai_check_to_journal",
        visited=visited,
    )

    for idx, (ws_type, schema, label) in enumerate(_GROWBOX_WIDGET_WS_CONTRACTS, start=100):
        payload = await _call_ws_command(
            hass,
            {"id": idx, "type": ws_type, "growbox": name, "language": "en"},
        )
        assert_matches_typeddict(payload, schema, label=label, visited=visited)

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
        visited=visited,
    )

    guide = await _call_ws_command(
        hass,
        {"id": 151, "type": WS_TYPE_FIELD_GUIDE_CONFIG, "language": "en"},
    )
    assert_matches_typeddict(guide, FieldGuideConfig, label="field_guide_config", visited=visited)


async def _validate_drying_and_unavailable_ws_contracts(
    hass: HomeAssistant,
    visited: set[type[Any]],
) -> None:
    """Validate drying overview/curing schemas and unavailable-probe ClimateTargetsPayload."""
    hass.states.async_set("sensor.dry_t", "19.0")
    hass.states.async_set("sensor.dry_h", "59.5")
    dry_entry = make_growbox_entry(
        name="Drying Tent",
        temp_sensors=("sensor.dry_t",),
        humidity_sensors=("sensor.dry_h",),
        initial_phase=GrowthPhase.DRYING.value,
    )
    dry_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(dry_entry.entry_id)
    await hass.async_block_till_done()

    for idx, (ws_type, schema, label) in enumerate(
        (
            (WS_TYPE_GROWBOX_OVERVIEW, GrowboxOverviewPayload, "drying.growbox_overview"),
            (WS_TYPE_CURING_OVERVIEW, CuringOverviewPayload, "drying.curing_overview"),
        ),
        start=200,
    ):
        payload = await _call_ws_command(
            hass,
            {"id": idx, "type": ws_type, "growbox": "Drying Tent", "language": "en"},
        )
        assert_matches_typeddict(payload, schema, label=label, visited=visited)

    # Make drying probe unavailable to exercise ClimateTargetsUnavailable.
    hass.states.async_set("sensor.dry_t", "unavailable")
    await dry_entry.runtime_data.coordinator.async_request_refresh()
    await hass.async_block_till_done()
    unavailable_payload = await _call_ws_command(
        hass,
        {
            "id": 202,
            "type": WS_TYPE_CLIMATE_TARGETS,
            "growbox": "Drying Tent",
            "language": "en",
        },
    )
    assert_matches_typeddict(
        unavailable_payload,
        ClimateTargetsPayload,
        label="drying.climate_targets_unavailable",
        visited=visited,
    )


async def _validate_settings_and_action_ws_contracts(
    hass: HomeAssistant,
    name: str,
    visited: set[type[Any]],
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
        upd_res, SettingsUpdateResultPayload, label="update_setting", visited=visited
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
        exp_res, SettingsExportPayload, label="export_settings", visited=visited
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
        imp_res, SettingsImportResultPayload, label="import_settings", visited=visited
    )

    issue_res = await _call_ws_command(
        hass,
        {
            "id": 78,
            "type": WS_TYPE_ISSUE_REPORT,
            "language": "en",
        },
    )
    assert_matches_typeddict(issue_res, IssueReportPayload, label="issue_report", visited=visited)

    upload_payload = await _call_ws_command(
        hass,
        {
            "id": 77,
            "type": WS_TYPE_AI_UPLOAD_PHOTO,
            "data": base64.b64encode(_PNG_1X1).decode("ascii"),
        },
    )
    assert_matches_typeddict(
        upload_payload, AiUploadPhotoPayload, label="ai_upload_photo", visited=visited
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
    assert snooze_payload == {"ok": True, "code": "open_window_cool", "dismissed": False}
    assert snooze_payload["ok"] is True
    assert snooze_payload["dismissed"] is False

    dash_payload = await _call_ws_command(
        hass,
        {"id": 80, "type": WS_TYPE_DASHBOARD_CONFIG, "language": "en"},
    )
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
    assert isinstance(section_payload, Mapping)
    assert section_payload.get("type") == "grid"
    assert isinstance(section_payload.get("cards"), list) and len(section_payload["cards"]) >= 1


async def _validate_not_found_ws_contracts(
    hass: HomeAssistant,
    visited: set[type[Any]],
) -> None:
    """Validate all 13 growbox widget WS commands return typed not-found payloads."""
    for idx, (ws_type, td, label) in enumerate(_GROWBOX_WIDGET_WS_CONTRACTS, start=300):
        nf = await _call_ws_command(
            hass,
            {"id": idx, "type": ws_type, "growbox": "Nonexistent Box", "language": "en"},
        )
        assert nf["found"] is False
        assert_matches_typeddict(nf, td, label=f"{label}(not_found)", visited=visited)


async def test_ws_command_registry_and_subscribe_contracts(hass: HomeAssistant) -> None:
    """All registered WS commands are tracked and every subscribe command emits a typed payload."""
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

    visited: set[type[Any]] = set()
    for idx, spec in enumerate(WIDGET_COMMAND_SPECS, start=400):
        if spec.subscribe_type is None:
            continue
        schema, label = _WIDGET_SCHEMA_BY_WS_TYPE[spec.ws_type]
        payload = await _subscribe_ws_initial_payload(
            hass,
            {
                "id": idx,
                "type": spec.subscribe_type,
                "growbox": entry.title,
                "language": "en",
            },
        )
        assert_matches_typeddict(payload, schema, label=f"subscribe.{label}", visited=visited)

    assert {
        _WIDGET_SCHEMA_BY_WS_TYPE[spec.ws_type][0]
        for spec in WIDGET_COMMAND_SPECS
        if spec.subscribe_type is not None
    } <= visited


async def test_live_ws_primary_widgets_and_field_guide_contracts(hass: HomeAssistant) -> None:
    """Primary widget WS commands, AI check save, and field guide conform to typed schemas."""
    entry, name = await _setup_rich_contract_tent(hass)
    await _seed_rich_contract_state(hass, entry)
    visited: set[type[Any]] = set()
    await _validate_primary_and_ai_ws_contracts(hass, name, visited)
    assert {
        GrowboxOverviewPayload,
        SaveAiCheckJournalPayload,
        FieldGuideConfig,
    } <= visited


async def test_live_ws_drying_unavailable_and_not_found_contracts(hass: HomeAssistant) -> None:
    """Drying, unavailable-probe, and not-found responses conform to typed schemas."""
    visited: set[type[Any]] = set()
    await _validate_drying_and_unavailable_ws_contracts(hass, visited)
    await _validate_not_found_ws_contracts(hass, visited)
    assert {GrowboxOverviewPayload, CuringOverviewPayload, ClimateTargetsPayload} <= visited


async def test_live_ws_settings_upload_and_action_contracts(hass: HomeAssistant) -> None:
    """Settings mutations, photo upload, snooze hint, and dashboard config conform to schemas."""
    entry, name = await _setup_rich_contract_tent(hass)
    await _seed_rich_contract_state(hass, entry)
    visited: set[type[Any]] = set()
    await _validate_settings_and_action_ws_contracts(hass, name, visited)
    assert {
        SettingsUpdateResultPayload,
        SettingsExportPayload,
        SettingsImportResultPayload,
        AiUploadPhotoPayload,
    } <= visited


async def test_live_ws_builders_cover_all_schema_typeddicts(hass: HomeAssistant) -> None:
    """Real backend WS commands must recursively satisfy 100% of ``frontend.schemas`` TypedDicts."""
    visited: set[type[Any]] = set()
    entry, name = await _setup_rich_contract_tent(hass)
    await _seed_rich_contract_state(hass, entry)

    await _validate_primary_and_ai_ws_contracts(hass, name, visited)
    await _validate_drying_and_unavailable_ws_contracts(hass, visited)
    await _validate_settings_and_action_ws_contracts(hass, name, visited)
    await _validate_not_found_ws_contracts(hass, visited)

    all_schemas = _all_schema_typeddicts()
    unvisited = sorted(td.__name__ for td in (all_schemas - visited))
    assert not unvisited, (
        f"{len(unvisited)}/{len(all_schemas)} schema TypedDicts were not validated: {unvisited}"
    )
