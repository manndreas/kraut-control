"""Contract tests verifying Python WS payload builders match ``schemas.py`` and generated TS."""

from __future__ import annotations

import base64
import inspect
import types
import typing
from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal, NotRequired, ReadOnly, Required, TypedDict
from unittest.mock import MagicMock

import pytest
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
from custom_components.kraut_control.frontend import (
    build_actuator_overview_response,
    build_climate_targets_response,
    build_curing_overview_response,
    build_field_guide_payload,
    build_growbox_overview_response,
    build_irrigation_overview_response,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
    build_phase_tip_response,
    build_run_overview_response,
    build_settings_catalog_response,
)
from custom_components.kraut_control.frontend import schemas as ws_schemas
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_AI_UPLOAD_PHOTO,
    WS_TYPE_DASHBOARD_CONFIG,
    WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
    WS_TYPE_SNOOZE_ACTION_HINT,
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
)
from custom_components.kraut_control.frontend.widgets import (
    async_import_settings_action,
    async_update_setting_action,
    build_camera_overview_response,
    build_export_settings_response,
)
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
from tools import generate_ws_types as ws_gen
from tools.generate_ws_types import OUTPUT_PATH, generate_ts_source

from ._helpers import create_tent, make_growbox_entry

REPO_ROOT = Path(__file__).resolve().parents[3]


def _unwrap_annotation(annotation: Any) -> Any:
    """Strip ``TypeAliasType``, ``NotRequired``, ``Required``, ``ReadOnly``, and ``Annotated``."""
    tp = annotation
    while True:
        if isinstance(tp, typing.TypeAliasType):
            tp = tp.__value__
            continue
        origin = typing.get_origin(tp)
        if origin in (NotRequired, Required, ReadOnly, typing.Annotated):
            tp = typing.get_args(tp)[0]
            continue
        return tp


def _validate_union(
    value: Any,
    args: tuple[Any, ...],
    tp: Any,
    *,
    label: str,
    visited: set[type[Any]],
) -> None:
    """Validate ``value`` against any branch of a Union type, recording only matched TypedDicts."""
    errors: list[str] = []
    # Try non-None branches first when value is not None so errors stay informative.
    ordered = sorted(args, key=lambda a: (a is types.NoneType) if value is not None else False)
    for branch in ordered:
        branch_visited: set[type[Any]] = set()
        try:
            _validate_value(value, branch, label=label, visited=branch_visited)
        except AssertionError as err:
            errors.append(str(err))
        else:
            visited.update(branch_visited)
            return
    raise AssertionError(f"{label}: value {value!r} matched no branch of {tp!r}: {errors}")


def _validate_tuple(
    value: Any,
    args: tuple[Any, ...],
    *,
    label: str,
    visited: set[type[Any]],
) -> None:
    """Validate fixed-length or variadic tuple annotations (accepting JSON list serialization)."""
    assert isinstance(value, (tuple, list)), (
        f"{label}: expected tuple/list, got {type(value).__name__}"
    )
    if len(args) == 2 and args[1] is Ellipsis:
        for idx, item in enumerate(value):
            _validate_value(item, args[0], label=f"{label}[{idx}]", visited=visited)
        return
    assert len(value) == len(args), (
        f"{label}: expected tuple of length {len(args)}, got {len(value)}"
    )
    for idx, (item, item_tp) in enumerate(zip(value, args, strict=True)):
        _validate_value(item, item_tp, label=f"{label}[{idx}]", visited=visited)


def _validate_primitive(value: Any, tp: Any, *, label: str) -> None:
    """Validate scalar primitive types with strict bool vs int/float separation."""
    if tp is bool:
        assert isinstance(value, bool), (
            f"{label}: expected bool, got {value!r} ({type(value).__name__})"
        )
        return
    if tp is int:
        assert isinstance(value, int) and not isinstance(value, bool), (
            f"{label}: expected int (not bool), got {value!r} ({type(value).__name__})"
        )
        return
    if tp is float:
        assert isinstance(value, (int, float)) and not isinstance(value, bool), (
            f"{label}: expected float|int (not bool), got {value!r} ({type(value).__name__})"
        )
        return
    if tp is str:
        assert isinstance(value, str), (
            f"{label}: expected str, got {value!r} ({type(value).__name__})"
        )
        return
    assert isinstance(value, tp), (
        f"{label}: expected {tp!r}, got {value!r} ({type(value).__name__})"
    )


def _validate_value(
    value: Any,
    annotation: Any,
    *,
    label: str,
    visited: set[type[Any]],
) -> None:
    """Recursively validate ``value`` against a runtime Python type annotation."""
    tp = _unwrap_annotation(annotation)

    if tp is Any or tp is object:
        return
    if tp is None or tp is types.NoneType:
        assert value is None, f"{label}: expected None, got {value!r} ({type(value).__name__})"
        return
    if typing.is_typeddict(tp):
        _assert_matches_typeddict(value, tp, label=label, visited=visited)
        return

    origin = typing.get_origin(tp)
    args = typing.get_args(tp)

    if origin is Literal:
        assert any(type(value) is type(lit) and value == lit for lit in args), (
            f"{label}: value {value!r} not in Literal{args!r}"
        )
        return
    if origin in (typing.Union, types.UnionType):
        _validate_union(value, args, tp, label=label, visited=visited)
        return
    if origin is list:
        assert isinstance(value, list), f"{label}: expected list, got {type(value).__name__}"
        item_tp = args[0] if args else Any
        for idx, item in enumerate(value):
            _validate_value(item, item_tp, label=f"{label}[{idx}]", visited=visited)
        return
    if origin is tuple:
        _validate_tuple(value, args, label=label, visited=visited)
        return
    if origin in (dict, Mapping):
        assert isinstance(value, Mapping), f"{label}: expected dict, got {type(value).__name__}"
        key_tp = args[0] if len(args) >= 1 else Any
        val_tp = args[1] if len(args) >= 2 else Any
        for k, v in value.items():
            _validate_value(k, key_tp, label=f"{label}.key({k!r})", visited=visited)
            _validate_value(v, val_tp, label=f"{label}[{k!r}]", visited=visited)
        return
    _validate_primitive(value, tp, label=label)


def _assert_matches_typeddict(
    payload: Mapping[str, Any],
    schema: type[Any],
    *,
    label: str,
    visited: set[type[Any]] | None = None,
) -> None:
    """Recursively assert that ``payload`` conforms to ``schema`` and every nested annotation."""
    assert isinstance(payload, Mapping), (
        f"{label}: expected Mapping for {schema.__name__}, got {type(payload).__name__}"
    )
    hints = typing.get_type_hints(schema, include_extras=True)
    base_optional = set(getattr(schema, "__optional_keys__", ()))
    required: set[str] = set()
    optional: set[str] = set()
    for key, hint in hints.items():
        origin = typing.get_origin(hint)
        if origin is NotRequired:
            optional.add(key)
        elif origin is Required:
            required.add(key)
        elif key in base_optional:
            optional.add(key)
        else:
            required.add(key)
    allowed = required | optional
    keys = set(payload.keys())
    missing = required - keys
    extra = keys - allowed
    assert not missing, f"{label}: missing required keys {sorted(missing)}"
    assert not extra, f"{label}: undeclared extra keys {sorted(extra)}"

    local_visited = visited if visited is not None else set()
    local_visited.add(schema)
    for key, val in payload.items():
        _validate_value(val, hints[key], label=f"{label}.{key}", visited=local_visited)


class _SampleNested(TypedDict):
    flag: bool
    count: int
    ratio: float
    kind: Literal["a", "b"]
    opt: NotRequired[str | None]


class _SampleOuter(TypedDict):
    items: list[_SampleNested]
    pair: tuple[float, float]
    extra: ReadOnly[dict[str, int]]


def test_recursive_typeddict_validator_rejects_type_violations() -> None:
    """Ensure the recursive validator enforces bool/int/float/Literal/nested TypedDict rules."""
    visited: set[type[Any]] = set()
    _assert_matches_typeddict(
        {
            "items": [{"flag": True, "count": 2, "ratio": 1, "kind": "a", "opt": None}],
            "pair": [1.0, 2.5],
            "extra": {"k": 3},
        },
        _SampleOuter,
        label="valid",
        visited=visited,
    )
    assert visited == {_SampleOuter, _SampleNested}

    # Reject int where bool is required
    with pytest.raises(AssertionError, match="expected bool"):
        _assert_matches_typeddict(
            {
                "items": [{"flag": 1, "count": 2, "ratio": 1.0, "kind": "a"}],
                "pair": [1, 2],
                "extra": {},
            },
            _SampleOuter,
            label="int_as_bool",
        )
    # Reject bool where int is required
    with pytest.raises(AssertionError, match="expected int"):
        _assert_matches_typeddict(
            {
                "items": [{"flag": True, "count": True, "ratio": 1.0, "kind": "a"}],
                "pair": [1, 2],
                "extra": {},
            },
            _SampleOuter,
            label="bool_as_int",
        )
    # Reject bool where float is required
    with pytest.raises(AssertionError, match="expected float"):
        _assert_matches_typeddict(
            {
                "items": [{"flag": True, "count": 1, "ratio": False, "kind": "a"}],
                "pair": [1, 2],
                "extra": {},
            },
            _SampleOuter,
            label="bool_as_float",
        )
    # Reject invalid Literal value
    with pytest.raises(AssertionError, match="Literal"):
        _assert_matches_typeddict(
            {
                "items": [{"flag": True, "count": 1, "ratio": 1.5, "kind": "c"}],
                "pair": [1, 2],
                "extra": {},
            },
            _SampleOuter,
            label="bad_literal",
        )


def test_generated_ws_types_are_in_sync(tmp_path: Path) -> None:
    """Generated ``frontend/src/generated/ws_types.ts`` must match ``schemas.py`` byte-for-byte."""
    expected = generate_ts_source()
    actual = OUTPUT_PATH.read_text(encoding="utf-8")
    assert actual == expected, (
        "frontend/src/generated/ws_types.ts is out of sync with schemas.py — run `make ws-types`"
    )
    assert ws_gen.main(["--check"]) == 0
    # Verify --check returns non-zero when output drifts without mutating the file
    stale_out = tmp_path / "ws_types.ts"
    stale_out.write_text("// stale\n", encoding="utf-8")
    orig_out = ws_gen.OUTPUT_PATH
    orig_root = ws_gen.REPO_ROOT
    try:
        ws_gen.OUTPUT_PATH = stale_out
        ws_gen.REPO_ROOT = tmp_path
        assert ws_gen.main(["--check"]) == 1
        assert stale_out.read_text(encoding="utf-8") == "// stale\n"
    finally:
        ws_gen.OUTPUT_PATH = orig_out
        ws_gen.REPO_ROOT = orig_root
    # Ensure schemas.py exposes clean runtime type hints for all payload TypedDicts
    for td in (
        ActuatorOverviewPayload,
        CameraOverviewPayload,
        ClimateTargetsPayload,
        CuringOverviewPayload,
        FieldGuideConfig,
        GrowboxOverviewPayload,
        IrrigationOverviewPayload,
        JournalPayload,
        LightCyclePayload,
        NavSummaryPayload,
        PhaseTipPayload,
        RunOverviewPayload,
        SaveAiCheckJournalPayload,
        SettingsCatalogPayload,
        SettingsUpdateResultPayload,
        SettingsExportPayload,
        SettingsImportResultPayload,
    ):
        hints = typing.get_type_hints(td, include_extras=True)
        assert hints, f"Expected annotations on {td.__name__}"


def _all_schema_typeddicts() -> set[type[Any]]:
    """Return every TypedDict class exported by ``frontend.schemas``."""
    return {obj for _, obj in inspect.getmembers(ws_schemas) if typing.is_typeddict(obj)}


async def test_live_ws_builders_conform_to_typed_schemas(hass: HomeAssistant) -> None:
    """Real backend WS builders must recursively satisfy 100% of ``frontend.schemas`` TypedDicts."""
    visited: set[type[Any]] = set()

    # 1. Richly configured flowering tent with dual probes, camera, irrigation, curing, lung room.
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

    coord = entry.runtime_data.coordinator
    now_utc = datetime.now(UTC)

    # Seed phase plan, role energy, snapshots, trichome check, light shift, action hint, limit, timer.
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

    # Save an AI check via real WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL so LastAiCheckInfo & JournalAiMetadata populate.
    save_ai_handler, save_ai_schema = hass.data["websocket_api"][WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL]
    save_ai_conn = MagicMock()
    save_ai_conn.user = MagicMock(id="contract-user")
    save_ai_handler(
        hass,
        save_ai_conn,
        save_ai_schema(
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
            }
        ),
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert not save_ai_conn.send_error.called, f"send_error: {save_ai_conn.send_error.call_args}"
    assert not save_ai_conn.async_handle_exception.called, (
        f"exception: {save_ai_conn.async_handle_exception.call_args}"
    )
    save_ai_conn.send_result.assert_called_once()
    save_ai_payload = save_ai_conn.send_result.call_args[0][1]
    _assert_matches_typeddict(
        save_ai_payload,
        SaveAiCheckJournalPayload,
        label="save_ai_check_to_journal",
        visited=visited,
    )

    # Validate all primary widget payload builders recursively.
    for builder, schema, label in (
        (build_nav_summary_response, NavSummaryPayload, "nav_summary"),
        (build_climate_targets_response, ClimateTargetsPayload, "climate_targets"),
        (build_light_cycle_response, LightCyclePayload, "light_cycle"),
        (build_actuator_overview_response, ActuatorOverviewPayload, "actuator_overview"),
        (build_journal_response, JournalPayload, "journal"),
        (build_phase_tip_response, PhaseTipPayload, "phase_tip"),
        (build_growbox_overview_response, GrowboxOverviewPayload, "growbox_overview"),
        (build_irrigation_overview_response, IrrigationOverviewPayload, "irrigation_overview"),
        (build_curing_overview_response, CuringOverviewPayload, "curing_overview"),
        (build_run_overview_response, RunOverviewPayload, "run_overview"),
        (build_camera_overview_response, CameraOverviewPayload, "camera_overview"),
        (build_settings_catalog_response, SettingsCatalogPayload, "settings_catalog"),
    ):
        payload = builder(hass, growbox=name, language="en")
        _assert_matches_typeddict(payload, schema, label=label, visited=visited)

    guide = build_field_guide_payload(hass, language="en")
    _assert_matches_typeddict(guide, FieldGuideConfig, label="field_guide_config", visited=visited)

    # 2. Second tent in DRYING phase (with unavailable probe variant) to exercise drying/curing & unavailable schemas.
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

    for builder, schema, label in (
        (build_growbox_overview_response, GrowboxOverviewPayload, "drying.growbox_overview"),
        (build_curing_overview_response, CuringOverviewPayload, "drying.curing_overview"),
    ):
        _assert_matches_typeddict(
            builder(hass, growbox="Drying Tent", language="en"),
            schema,
            label=label,
            visited=visited,
        )

    # Make drying probe unavailable to exercise ClimateTargetsUnavailable.
    hass.states.async_set("sensor.dry_t", "unavailable")
    await dry_entry.runtime_data.coordinator.async_request_refresh()
    await hass.async_block_till_done()
    _assert_matches_typeddict(
        build_climate_targets_response(hass, growbox="Drying Tent", language="en"),
        ClimateTargetsPayload,
        label="drying.climate_targets_unavailable",
        visited=visited,
    )

    # 3. Settings mutation, export, and dry-run import responses.
    upd_res = await async_update_setting_action(
        hass, growbox=name, key="electricity_price_per_kwh", value=0.38
    )
    _assert_matches_typeddict(
        upd_res, SettingsUpdateResultPayload, label="update_setting", visited=visited
    )
    exp_res = build_export_settings_response(hass, growbox=name)
    _assert_matches_typeddict(
        exp_res, SettingsExportPayload, label="export_settings", visited=visited
    )
    imp_res = await async_import_settings_action(
        hass,
        growbox=name,
        settings={"electricity_price_per_kwh": 0.41},
        dry_run=True,
        language="en",
    )
    _assert_matches_typeddict(
        imp_res, SettingsImportResultPayload, label="import_settings", visited=visited
    )

    # 4. Validate AiUploadPhotoPayload against real kraut_control/ai_upload_photo WS response.
    png_1x1 = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
        b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    upload_handler, upload_schema = hass.data["websocket_api"][WS_TYPE_AI_UPLOAD_PHOTO]
    upload_conn = MagicMock()
    upload_conn.user = MagicMock(id="contract-user")
    upload_handler(
        hass,
        upload_conn,
        upload_schema(
            {
                "id": 77,
                "type": WS_TYPE_AI_UPLOAD_PHOTO,
                "data": base64.b64encode(png_1x1).decode("ascii"),
            }
        ),
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    upload_conn.send_result.assert_called_once()
    upload_payload = upload_conn.send_result.call_args[0][1]
    _assert_matches_typeddict(
        upload_payload, AiUploadPhotoPayload, label="ai_upload_photo", visited=visited
    )

    # 5. Validate WS_TYPE_SNOOZE_ACTION_HINT and WS_TYPE_DASHBOARD_CONFIG responses.
    snooze_handler, snooze_schema = hass.data["websocket_api"][WS_TYPE_SNOOZE_ACTION_HINT]
    snooze_conn = MagicMock()
    snooze_handler(
        hass,
        snooze_conn,
        snooze_schema(
            {
                "id": 79,
                "type": WS_TYPE_SNOOZE_ACTION_HINT,
                "growbox": name,
                "code": "open_window_cool",
                "snooze_minutes": 60,
                "dismiss": False,
            }
        ),
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    snooze_conn.send_result.assert_called_once()
    snooze_payload = snooze_conn.send_result.call_args[0][1]
    assert snooze_payload == {"ok": True, "code": "open_window_cool", "dismissed": False}

    dash_handler, dash_schema = hass.data["websocket_api"][WS_TYPE_DASHBOARD_CONFIG]
    dash_conn = MagicMock()
    dash_handler(
        hass,
        dash_conn,
        dash_schema({"id": 80, "type": WS_TYPE_DASHBOARD_CONFIG, "language": "en"}),
    )
    dash_conn.send_result.assert_called_once()
    dash_payload = dash_conn.send_result.call_args[0][1]
    assert isinstance(dash_payload, Mapping)
    assert isinstance(dash_payload.get("views"), list) and len(dash_payload["views"]) >= 1

    # 6. Verify not-found responses also satisfy their TypedDict contracts.
    for fn, td, label in (
        (build_nav_summary_response, NavSummaryPayload, "nav_summary(not_found)"),
        (build_climate_targets_response, ClimateTargetsPayload, "climate_targets(not_found)"),
        (build_light_cycle_response, LightCyclePayload, "light_cycle(not_found)"),
        (build_actuator_overview_response, ActuatorOverviewPayload, "actuator_overview(not_found)"),
        (build_journal_response, JournalPayload, "journal(not_found)"),
        (build_phase_tip_response, PhaseTipPayload, "phase_tip(not_found)"),
        (build_growbox_overview_response, GrowboxOverviewPayload, "growbox_overview(not_found)"),
        (
            build_irrigation_overview_response,
            IrrigationOverviewPayload,
            "irrigation_overview(not_found)",
        ),
        (build_curing_overview_response, CuringOverviewPayload, "curing_overview(not_found)"),
        (build_run_overview_response, RunOverviewPayload, "run_overview(not_found)"),
        (build_camera_overview_response, CameraOverviewPayload, "camera_overview(not_found)"),
        (build_settings_catalog_response, SettingsCatalogPayload, "settings_catalog(not_found)"),
    ):
        nf = fn(hass, growbox="Nonexistent Box", language="en")
        assert nf["found"] is False
        _assert_matches_typeddict(nf, td, label=label, visited=visited)

    # 7. Meta-assertion: 100% of all TypedDicts exported by frontend.schemas must be validated!
    all_schemas = _all_schema_typeddicts()
    unvisited = sorted(td.__name__ for td in (all_schemas - visited))
    assert not unvisited, (
        f"{len(unvisited)}/{len(all_schemas)} schema TypedDicts were not validated: {unvisited}"
    )
