"""Unit and integration tests for KrautControl run lifecycle and export services."""

from __future__ import annotations

import math
from datetime import UTC, datetime
from pathlib import Path
from types import MappingProxyType
from typing import Any, cast
from unittest.mock import AsyncMock, patch

import probatio as vol
import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_BREEDER,
    CONF_CULTIVAR,
    CONF_DRY_YIELD_GRAMS,
    CONF_EXPECTED_HARVEST_DAY,
    CONF_GENETICS_TYPE,
    CONF_HARVEST_READY_MARKED,
    CONF_HARVEST_SLOT_PREFERENCE,
    CONF_INITIAL_PHASE,
    CONF_NEXT_PHASE,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PLANT_COUNT,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_RUN_TYPE,
    CONF_SAVE_EXPORT,
    CONF_SOURCE_MOTHER_ENTRY_ID,
    CONF_SOURCE_MOTHER_LABEL,
    CONF_SOURCE_MOTHER_RUN_ID,
    CONF_SUBSTRATE_NOTE,
    DEFAULT_PHASE_DAY,
    DOMAIN,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    MAX_EXPECTED_HARVEST_DAY,
    MIN_EXPECTED_HARVEST_DAY,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_RESET_CARBON_FILTER_WEAR,
    SERVICE_SET_PHASE_DAY,
    SERVICE_SET_PHASE_PLAN,
    SERVICE_START_NEW_RUN,
    SERVICE_UPDATE_RUN_METADATA,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
)
from custom_components.kraut_control.engine import (
    PLAN_PHASES,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    RunType,
)
from custom_components.kraut_control.runs.export import (
    RUN_SELECTION_LATEST,
    async_build_growbox_export,
)
from custom_components.kraut_control.runs.export_schema import ExportPayload
from custom_components.kraut_control.runs.lifecycle import UNSET
from custom_components.kraut_control.services import runs as runs_services
from custom_components.kraut_control.services.const import (
    ATTR_FORMAT,
    ATTR_INCLUDE_STATISTICS,
    ATTR_INCLUDE_TIMELAPSE,
    ATTR_KEEP_PHASE_PLAN,
    ATTR_LANGUAGE,
    ATTR_RESET_TO_DEFAULTS,
    ATTR_RUN_ID,
    ATTR_RUN_SELECTION,
    ATTR_SAVE_TO_FILE,
    ATTR_STATISTICS_RESOLUTION,
)
from custom_components.kraut_control.services.runs import (
    EXPORT_DASHBOARD_SCHEMA,
    EXPORT_RUN_DATA_SCHEMA,
    FINISH_RUN_SCHEMA,
    RESET_CARBON_FILTER_WEAR_SCHEMA,
    SET_PHASE_DAY_SCHEMA,
    SET_PHASE_PLAN_SCHEMA,
    START_NEW_RUN_SCHEMA,
    UPDATE_RUN_METADATA_SCHEMA,
    _export_run_label,
    _handle_export_dashboard,
    _handle_export_run_data,
    _handle_finish_run,
    _handle_reset_carbon_filter_wear,
    _handle_set_phase_day,
    _handle_set_phase_plan,
    _handle_start_new_run,
    _handle_update_run_metadata,
)

from ._helpers import make_growbox_entry, status_entity_id


def _call(hass: HomeAssistant, service: str, data: dict[str, Any]) -> ServiceCall:
    return ServiceCall(hass, DOMAIN, service, data)


async def _setup_growbox(
    hass: HomeAssistant,
    *,
    entry_id: str,
    name: str,
    suffix: str,
    genetics_type: str = GeneticsType.PHOTOPERIOD.value,
    initial_phase: str = GrowthPhase.EARLY_VEG.value,
) -> MockConfigEntry:
    temp_eid = f"sensor.runs_svc_t_{suffix}"
    hum_eid = f"sensor.runs_svc_h_{suffix}"
    hass.states.async_set(temp_eid, "24.0")
    hass.states.async_set(hum_eid, "55.0")
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"runs_svc_{suffix}",
        name=name,
        temp_sensors=(temp_eid,),
        humidity_sensors=(hum_eid,),
        genetics_type=genetics_type,
        initial_phase=initial_phase,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_module_exports_sorted_and_complete() -> None:
    """services.runs exposes all expected schemas and handlers in sorted __all__ order."""
    expected = [
        "EXPORT_DASHBOARD_SCHEMA",
        "EXPORT_RUN_DATA_SCHEMA",
        "FINISH_RUN_SCHEMA",
        "RESET_CARBON_FILTER_WEAR_SCHEMA",
        "RESET_SETUP_RECOMMENDATIONS_SCHEMA",
        "SET_PHASE_DAY_SCHEMA",
        "SET_PHASE_PLAN_SCHEMA",
        "START_NEW_RUN_SCHEMA",
        "UPDATE_RUN_METADATA_SCHEMA",
        "_handle_export_dashboard",
        "_handle_export_run_data",
        "_handle_finish_run",
        "_handle_reset_carbon_filter_wear",
        "_handle_reset_setup_recommendations",
        "_handle_set_phase_day",
        "_handle_set_phase_plan",
        "_handle_start_new_run",
        "_handle_update_run_metadata",
    ]
    assert runs_services.__all__ == expected


def test_start_new_run_schema_defaults_and_valid_coercions() -> None:
    """START_NEW_RUN_SCHEMA applies defaults and coerces exact numeric and boolean inputs."""
    minimal = START_NEW_RUN_SCHEMA({"entity_id": "all"})
    assert minimal[CONF_RUN_TYPE] == RunType.STANDARD.value
    assert CONF_INITIAL_PHASE not in minimal
    assert minimal[CONF_PHASE_DAY] == DEFAULT_PHASE_DAY
    assert minimal[ATTR_KEEP_PHASE_PLAN] is False
    assert CONF_PLANT_COUNT not in minimal
    assert CONF_OPERATING_MODE not in minimal

    full = START_NEW_RUN_SCHEMA(
        {
            "entity_id": "all",
            CONF_RUN_TYPE: RunType.MOTHER.value,
            CONF_INITIAL_PHASE: GrowthPhase.EARLY_VEG.value,
            CONF_RUN_NAME: "Autumn Run",
            CONF_GENETICS_TYPE: GeneticsType.AUTOFLOWER.value,
            CONF_CULTIVAR: "Northern Lights",
            CONF_BREEDER: "Sensi",
            CONF_PLANT_COUNT: 4.0,
            CONF_SUBSTRATE_NOTE: "11 L Coco",
            CONF_SOURCE_MOTHER_ENTRY_ID: "mother_entry_1",
            CONF_SOURCE_MOTHER_RUN_ID: "run-001",
            CONF_SOURCE_MOTHER_LABEL: "Mother Tent · NL",
            CONF_PHASE_DAY: " 14 ",
            CONF_OPERATING_MODE: OperatingMode.MANUAL.value,
            ATTR_KEEP_PHASE_PLAN: "yes",
        }
    )
    assert full[CONF_RUN_TYPE] == RunType.MOTHER.value
    assert full[CONF_PLANT_COUNT] == 4
    assert type(full[CONF_PLANT_COUNT]) is int
    assert full[CONF_PHASE_DAY] == 14
    assert type(full[CONF_PHASE_DAY]) is int
    assert full[ATTR_KEEP_PHASE_PLAN] is True


@pytest.mark.parametrize(
    ("field", "bad_value"),
    [
        (CONF_INITIAL_PHASE, "unknown"),
        (CONF_INITIAL_PHASE, None),
        (CONF_GENETICS_TYPE, "ruderalis"),
        (CONF_GENETICS_TYPE, None),
        (CONF_OPERATING_MODE, "turbo"),
        (CONF_OPERATING_MODE, None),
        (CONF_PLANT_COUNT, 0),
        (CONF_PLANT_COUNT, -1),
        (CONF_PLANT_COUNT, 501),
        (CONF_PLANT_COUNT, 2.5),
        (CONF_PLANT_COUNT, True),
        (CONF_PLANT_COUNT, False),
        (CONF_PLANT_COUNT, float("nan")),
        (CONF_PLANT_COUNT, float("inf")),
        (CONF_PLANT_COUNT, None),
        (CONF_PHASE_DAY, 0),
        (CONF_PHASE_DAY, 366),
        (CONF_PHASE_DAY, 3.7),
        (CONF_PHASE_DAY, True),
        (CONF_PHASE_DAY, float("nan")),
        (CONF_PHASE_DAY, None),
        (ATTR_KEEP_PHASE_PLAN, "maybe"),
        (ATTR_KEEP_PHASE_PLAN, None),
        (ATTR_KEEP_PHASE_PLAN, []),
        (CONF_RUN_NAME, None),
        (CONF_RUN_NAME, ["bad"]),
        (CONF_CULTIVAR, {"a": 1}),
    ],
)
def test_start_new_run_schema_rejections(field: str, bad_value: object) -> None:
    """START_NEW_RUN_SCHEMA rejects invalid enums, out-of-range ints, bools, and containers."""
    with pytest.raises(vol.Invalid):
        START_NEW_RUN_SCHEMA({"entity_id": "all", field: bad_value})


def test_set_phase_day_and_finish_run_schemas() -> None:
    """SET_PHASE_DAY_SCHEMA and FINISH_RUN_SCHEMA enforce strict bounds and enum constraints."""
    assert SET_PHASE_DAY_SCHEMA({"entity_id": "all", CONF_PHASE_DAY: 1})[CONF_PHASE_DAY] == 1
    assert SET_PHASE_DAY_SCHEMA({"entity_id": "all", CONF_PHASE_DAY: 365})[CONF_PHASE_DAY] == 365
    assert SET_PHASE_DAY_SCHEMA({"entity_id": "all", CONF_PHASE_DAY: " 7 "})[CONF_PHASE_DAY] == 7
    with pytest.raises(vol.Invalid):
        SET_PHASE_DAY_SCHEMA({"entity_id": "all"})

    for bad_day in (0, -1, 366, 3.7, True, False, None, float("nan"), float("inf"), "bad"):
        with pytest.raises(vol.Invalid):
            SET_PHASE_DAY_SCHEMA({"entity_id": "all", CONF_PHASE_DAY: bad_day})

    finish_default = FINISH_RUN_SCHEMA({"entity_id": "all"})
    assert finish_default[CONF_NEXT_PHASE] == GrowthPhase.DRYING.value
    assert CONF_SAVE_EXPORT not in finish_default

    finish_parsed = FINISH_RUN_SCHEMA(
        {
            "entity_id": "all",
            CONF_NEXT_PHASE: GrowthPhase.CURING.value,
            CONF_DRY_YIELD_GRAMS: -0.0,
            CONF_RUN_NOTES: "Clean cure",
            CONF_SAVE_EXPORT: "false",
        }
    )
    assert finish_parsed[CONF_NEXT_PHASE] == GrowthPhase.CURING.value
    assert finish_parsed[CONF_DRY_YIELD_GRAMS] == 0.0
    assert math.copysign(1.0, finish_parsed[CONF_DRY_YIELD_GRAMS]) == 1.0
    assert finish_parsed[CONF_SAVE_EXPORT] is False

    for bad_finish in (
        {CONF_NEXT_PHASE: GrowthPhase.SEEDLING.value},
        {CONF_NEXT_PHASE: None},
        {CONF_DRY_YIELD_GRAMS: -0.1},
        {CONF_DRY_YIELD_GRAMS: 10000.1},
        {CONF_DRY_YIELD_GRAMS: True},
        {CONF_DRY_YIELD_GRAMS: float("nan")},
        {CONF_DRY_YIELD_GRAMS: float("inf")},
        {CONF_DRY_YIELD_GRAMS: None},
        {CONF_SAVE_EXPORT: "maybe"},
        {CONF_SAVE_EXPORT: None},
        {CONF_RUN_NOTES: ["bad"]},
    ):
        with pytest.raises(vol.Invalid):
            FINISH_RUN_SCHEMA({"entity_id": "all", **bad_finish})


def test_update_run_metadata_schema_nullability_and_bounds() -> None:
    """UPDATE_RUN_METADATA_SCHEMA preserves explicit None clears and rejects booleans for 0."""
    cleared = UPDATE_RUN_METADATA_SCHEMA(
        {
            "entity_id": "all",
            CONF_RUN_NAME: None,
            CONF_CULTIVAR: None,
            CONF_BREEDER: None,
            CONF_PLANT_COUNT: None,
            CONF_SUBSTRATE_NOTE: None,
            CONF_DRY_YIELD_GRAMS: None,
            CONF_EXPECTED_HARVEST_DAY: None,
        }
    )
    for key in (
        CONF_RUN_NAME,
        CONF_CULTIVAR,
        CONF_BREEDER,
        CONF_PLANT_COUNT,
        CONF_SUBSTRATE_NOTE,
        CONF_DRY_YIELD_GRAMS,
        CONF_EXPECTED_HARVEST_DAY,
    ):
        assert cleared[key] is None

    # 0 / 0.0 / "0" clear tokens coerce to exact int 0; in-range values coerce to exact int/float.
    for raw_zero in (0, 0.0, -0.0, "0", " 0 "):
        parsed_zero = UPDATE_RUN_METADATA_SCHEMA(
            {
                "entity_id": "all",
                CONF_PLANT_COUNT: raw_zero,
                CONF_EXPECTED_HARVEST_DAY: raw_zero,
            }
        )
        assert parsed_zero[CONF_PLANT_COUNT] == 0
        assert type(parsed_zero[CONF_PLANT_COUNT]) is int
        assert parsed_zero[CONF_EXPECTED_HARVEST_DAY] == 0
        assert type(parsed_zero[CONF_EXPECTED_HARVEST_DAY]) is int

    valid = UPDATE_RUN_METADATA_SCHEMA(
        {
            "entity_id": "all",
            ATTR_RUN_ID: "run-001",
            CONF_GENETICS_TYPE: GeneticsType.AUTOFLOWER.value,
            CONF_PLANT_COUNT: " 4 ",
            CONF_DRY_YIELD_GRAMS: " 185.5 ",
            CONF_EXPECTED_HARVEST_DAY: 63.0,
            CONF_HARVEST_SLOT_PREFERENCE: HARVEST_SLOT_END_OF_DARK,
            CONF_HARVEST_READY_MARKED: "false",
        }
    )
    assert valid[CONF_PLANT_COUNT] == 4
    assert valid[CONF_DRY_YIELD_GRAMS] == 185.5
    assert valid[CONF_EXPECTED_HARVEST_DAY] == 63
    assert type(valid[CONF_EXPECTED_HARVEST_DAY]) is int
    assert valid[CONF_HARVEST_READY_MARKED] is False


@pytest.mark.parametrize(
    ("field", "bad_value"),
    [
        (ATTR_RUN_ID, None),
        (ATTR_RUN_ID, ["run-001"]),
        (CONF_GENETICS_TYPE, None),
        (CONF_GENETICS_TYPE, "unknown"),
        (CONF_PLANT_COUNT, -1),
        (CONF_PLANT_COUNT, 501),
        (CONF_PLANT_COUNT, 2.5),
        (CONF_PLANT_COUNT, True),
        (CONF_PLANT_COUNT, False),
        (CONF_DRY_YIELD_GRAMS, -0.1),
        (CONF_DRY_YIELD_GRAMS, 10000.1),
        (CONF_DRY_YIELD_GRAMS, True),
        (CONF_DRY_YIELD_GRAMS, float("nan")),
        (CONF_EXPECTED_HARVEST_DAY, False),
        (CONF_EXPECTED_HARVEST_DAY, True),
        (CONF_EXPECTED_HARVEST_DAY, -1),
        (CONF_EXPECTED_HARVEST_DAY, 1),
        (CONF_EXPECTED_HARVEST_DAY, MIN_EXPECTED_HARVEST_DAY - 1),
        (CONF_EXPECTED_HARVEST_DAY, MAX_EXPECTED_HARVEST_DAY + 1),
        (CONF_EXPECTED_HARVEST_DAY, 63.5),
        (CONF_EXPECTED_HARVEST_DAY, float("inf")),
        (CONF_HARVEST_SLOT_PREFERENCE, None),
        (CONF_HARVEST_SLOT_PREFERENCE, "midnight"),
        (CONF_HARVEST_READY_MARKED, None),
        (CONF_HARVEST_READY_MARKED, "maybe"),
    ],
)
def test_update_run_metadata_schema_rejections(field: str, bad_value: object) -> None:
    """UPDATE_RUN_METADATA_SCHEMA rejects booleans, fractions, out-of-range, and bad non-nulls."""
    with pytest.raises(vol.Invalid):
        UPDATE_RUN_METADATA_SCHEMA({"entity_id": "all", field: bad_value})


def test_export_filter_and_phase_plan_schemas() -> None:
    """Export, filter-wear, and phase-plan schemas enforce strict typing and bounds."""
    assert EXPORT_DASHBOARD_SCHEMA({}) == {ATTR_FORMAT: "yaml"}
    assert EXPORT_DASHBOARD_SCHEMA({ATTR_FORMAT: "json", ATTR_LANGUAGE: "de"}) == {
        ATTR_FORMAT: "json",
        ATTR_LANGUAGE: "de",
    }
    for bad_dash in (
        {ATTR_FORMAT: "xml"},
        {ATTR_FORMAT: None},
        {ATTR_LANGUAGE: None},
        {ATTR_LANGUAGE: 123},
        {ATTR_LANGUAGE: True},
        {ATTR_LANGUAGE: ["de"]},
    ):
        with pytest.raises(vol.Invalid):
            EXPORT_DASHBOARD_SCHEMA(bad_dash)

    exp_default = EXPORT_RUN_DATA_SCHEMA({"entity_id": "all"})
    assert exp_default[ATTR_RUN_SELECTION] == RUN_SELECTION_LATEST
    assert exp_default[ATTR_FORMAT] == EXPORT_FORMAT_JSON
    assert exp_default[ATTR_INCLUDE_STATISTICS] is True
    assert exp_default[ATTR_STATISTICS_RESOLUTION] == STATISTICS_RESOLUTION_DAY
    assert exp_default[ATTR_INCLUDE_TIMELAPSE] is True
    assert exp_default[ATTR_SAVE_TO_FILE] is False

    exp_trimmed = EXPORT_RUN_DATA_SCHEMA(
        {
            "entity_id": "all",
            ATTR_RUN_SELECTION: "   ",
            ATTR_FORMAT: EXPORT_FORMAT_MARKDOWN,
            ATTR_STATISTICS_RESOLUTION: STATISTICS_RESOLUTION_HOUR,
            ATTR_INCLUDE_STATISTICS: "false",
            ATTR_INCLUDE_TIMELAPSE: "no",
            ATTR_SAVE_TO_FILE: "yes",
        }
    )
    assert exp_trimmed[ATTR_RUN_SELECTION] == RUN_SELECTION_LATEST
    assert exp_trimmed[ATTR_INCLUDE_STATISTICS] is False
    assert exp_trimmed[ATTR_INCLUDE_TIMELAPSE] is False
    assert exp_trimmed[ATTR_SAVE_TO_FILE] is True

    for bad_exp in (
        {ATTR_RUN_SELECTION: None},
        {ATTR_RUN_SELECTION: True},
        {ATTR_RUN_SELECTION: 123},
        {ATTR_RUN_SELECTION: ["all"]},
        {ATTR_FORMAT: "csv"},
        {ATTR_STATISTICS_RESOLUTION: "minute"},
        {ATTR_SAVE_TO_FILE: "maybe"},
    ):
        with pytest.raises(vol.Invalid):
            EXPORT_RUN_DATA_SCHEMA({"entity_id": "all", **bad_exp})

    assert RESET_CARBON_FILTER_WEAR_SCHEMA({"entity_id": "all"}) == {"entity_id": "all"}
    with pytest.raises(vol.Invalid):
        RESET_CARBON_FILTER_WEAR_SCHEMA({"entity_id": "all", "extra": 1})

    plan_valid = SET_PHASE_PLAN_SCHEMA(
        {
            "entity_id": "all",
            "seedling": 10.0,
            "drying": " 12 ",
            ATTR_RESET_TO_DEFAULTS: "false",
        }
    )
    assert plan_valid["seedling"] == 10
    assert type(plan_valid["seedling"]) is int
    assert plan_valid["drying"] == 12
    assert plan_valid[ATTR_RESET_TO_DEFAULTS] is False

    for bad_plan in (
        {"curing": 14},
        {"unknown_phase": 10},
        {"early_veg": 0},
        {"early_veg": 366},
        {"early_veg": 7.5},
        {"early_veg": True},
        {"early_veg": None},
        {ATTR_RESET_TO_DEFAULTS: "maybe"},
    ):
        with pytest.raises(vol.Invalid):
            SET_PHASE_PLAN_SCHEMA({"entity_id": "all", **bad_plan})


async def test_handle_start_new_run_service_direct_and_multi_target(hass: HomeAssistant) -> None:
    """start_new_run handles schema defaults, direct None/false strings, and multi-target order."""
    tent_z = await _setup_growbox(
        hass, entry_id="01KRAUT_RUN_START_Z", name="Start Tent Z", suffix="stz"
    )
    tent_a = await _setup_growbox(
        hass, entry_id="01KRAUT_RUN_START_A", name="Start Tent A", suffix="sta"
    )
    status_a = status_entity_id(hass, tent_a.entry_id)
    coord_a = tent_a.runtime_data.coordinator

    coord_a.stored_state.current_run_phase_plan = {"early_veg": 9}

    # Direct call: explicit None defaults safely (never "None"), and "false" resets custom plan.
    await _handle_start_new_run(
        hass,
        _call(
            hass,
            SERVICE_START_NEW_RUN,
            {
                "entity_id": status_a,
                CONF_INITIAL_PHASE: None,
                CONF_PHASE_DAY: None,
                CONF_OPERATING_MODE: None,
                CONF_GENETICS_TYPE: None,
                CONF_RUN_NAME: None,
                CONF_PLANT_COUNT: None,
                ATTR_KEEP_PHASE_PLAN: "false",
            },
        ),
    )
    assert coord_a.stored_state.active_phase.value == GrowthPhase.SEEDLING.value
    assert coord_a.stored_state.current_run_phase_plan == {}

    # Direct call: StrEnum instances, whole floats, numeric strings, and keep_phase_plan="yes".
    coord_a.stored_state.current_run_phase_plan = {"drying": 11}
    await _handle_start_new_run(
        hass,
        _call(
            hass,
            SERVICE_START_NEW_RUN,
            {
                "entity_id": status_a,
                CONF_INITIAL_PHASE: GrowthPhase.EARLY_FLOWER,
                CONF_OPERATING_MODE: OperatingMode.MANUAL,
                CONF_GENETICS_TYPE: GeneticsType.AUTOFLOWER,
                CONF_RUN_NAME: "Direct Run",
                CONF_CULTIVAR: "Amnesia Haze",
                CONF_BREEDER: "Soma",
                CONF_PLANT_COUNT: 3.0,
                CONF_SUBSTRATE_NOTE: "Soil",
                CONF_PHASE_DAY: " 7 ",
                ATTR_KEEP_PHASE_PLAN: "yes",
            },
        ),
    )
    assert coord_a.stored_state.active_phase.value == GrowthPhase.EARLY_FLOWER.value
    assert coord_a.stored_state.operating_mode is OperatingMode.MANUAL
    assert coord_a.stored_state.current_run_metadata.run_name == "Direct Run"
    assert coord_a.stored_state.current_run_metadata.plant_count == 3
    assert coord_a.stored_state.current_run_phase_plan == {"drying": 11}

    # Multi-target dispatch via HA service preserves deterministic entry_id order.
    order: list[str] = []

    def _recorder(entry_id: str) -> AsyncMock:
        async def _record(**_: object) -> None:
            order.append(entry_id)

        return AsyncMock(side_effect=_record)

    with (
        patch.object(
            tent_a.runtime_data.coordinator, "async_start_new_run", _recorder(tent_a.entry_id)
        ),
        patch.object(
            tent_z.runtime_data.coordinator, "async_start_new_run", _recorder(tent_z.entry_id)
        ),
    ):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_START_NEW_RUN,
            {"entity_id": "all", CONF_INITIAL_PHASE: GrowthPhase.SEEDLING.value},
            blocking=True,
        )
    assert order == [tent_a.entry_id, tent_z.entry_id]


@pytest.mark.parametrize(
    "bad_payload",
    [
        {CONF_INITIAL_PHASE: "invalid_phase"},
        {CONF_INITIAL_PHASE: 123},
        {CONF_OPERATING_MODE: "invalid_mode"},
        {CONF_GENETICS_TYPE: "invalid_genetics"},
        {CONF_PLANT_COUNT: 0},
        {CONF_PLANT_COUNT: 501},
        {CONF_PLANT_COUNT: 2.5},
        {CONF_PLANT_COUNT: True},
        {CONF_PHASE_DAY: 0},
        {CONF_PHASE_DAY: 366},
        {CONF_PHASE_DAY: 3.7},
        {CONF_PHASE_DAY: True},
        {CONF_PHASE_DAY: float("nan")},
        {ATTR_KEEP_PHASE_PLAN: "maybe"},
        {CONF_RUN_NAME: ["bad"]},
    ],
)
async def test_handle_start_new_run_direct_rejects_invalid_inputs(
    hass: HomeAssistant,
    bad_payload: dict[str, Any],
) -> None:
    """Direct _handle_start_new_run fails fast with vol.Invalid before touching coordinators."""
    entry = await _setup_growbox(
        hass, entry_id="01KRAUT_RUN_STBAD", name="Bad Start Tent", suffix="stbad"
    )
    coord = entry.runtime_data.coordinator
    with patch.object(coord, "async_start_new_run", new_callable=AsyncMock) as mock_start:
        with pytest.raises(vol.Invalid):
            await _handle_start_new_run(
                hass,
                _call(
                    hass,
                    SERVICE_START_NEW_RUN,
                    {"entity_id": status_entity_id(hass, entry.entry_id), **bad_payload},
                ),
            )
        mock_start.assert_not_awaited()


async def test_handle_set_phase_day_direct_and_rejections(hass: HomeAssistant) -> None:
    """_handle_set_phase_day coerces whole floats/strings and rejects missing/invalid days."""
    entry = await _setup_growbox(
        hass, entry_id="01KRAUT_RUN_DAY1", name="Phase Day Tent", suffix="day1"
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    await _handle_set_phase_day(
        hass, _call(hass, SERVICE_SET_PHASE_DAY, {"entity_id": status_eid, CONF_PHASE_DAY: 12.0})
    )
    assert int(hass.states.get("sensor.phase_day_tent_phase_day").state) == 12  # type: ignore[union-attr]

    await _handle_set_phase_day(
        hass, _call(hass, SERVICE_SET_PHASE_DAY, {"entity_id": status_eid, CONF_PHASE_DAY: " 25 "})
    )
    assert int(hass.states.get("sensor.phase_day_tent_phase_day").state) == 25  # type: ignore[union-attr]

    with patch.object(coord, "async_set_phase_day", new_callable=AsyncMock) as mock_day:
        for bad_data in (
            {"entity_id": status_eid},
            {"entity_id": status_eid, CONF_PHASE_DAY: None},
            {"entity_id": status_eid, CONF_PHASE_DAY: True},
            {"entity_id": status_eid, CONF_PHASE_DAY: False},
            {"entity_id": status_eid, CONF_PHASE_DAY: 3.7},
            {"entity_id": status_eid, CONF_PHASE_DAY: 0},
            {"entity_id": status_eid, CONF_PHASE_DAY: 366},
            {"entity_id": status_eid, CONF_PHASE_DAY: float("nan")},
            {"entity_id": status_eid, CONF_PHASE_DAY: float("inf")},
        ):
            with pytest.raises(vol.Invalid):
                await _handle_set_phase_day(hass, _call(hass, SERVICE_SET_PHASE_DAY, bad_data))
        mock_day.assert_not_awaited()


async def test_handle_finish_run_direct_coercion_and_rejections(hass: HomeAssistant) -> None:
    """_handle_finish_run defaults safely, coerces save_export cleanly, and rejects bad phases."""
    entry = await _setup_growbox(
        hass, entry_id="01KRAUT_RUN_FIN1", name="Finish Tent", suffix="fin1"
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    # Direct call with omitted/None optional fields defaults to DRYING and save_export=None.
    with patch.object(coord, "async_finish_run", new_callable=AsyncMock) as mock_finish:
        await _handle_finish_run(
            hass,
            _call(
                hass,
                SERVICE_FINISH_RUN,
                {
                    "entity_id": status_eid,
                    CONF_NEXT_PHASE: None,
                    CONF_RUN_NOTES: None,
                    CONF_DRY_YIELD_GRAMS: None,
                    CONF_SAVE_EXPORT: None,
                },
            ),
        )
        mock_finish.assert_awaited_once_with(
            next_phase=GrowthPhase.DRYING,
            notes=None,
            save_export=None,
            dry_yield_grams=None,
        )

    # Direct call: string "false" for save_export stays False (never bool("false") == True),
    # and -0.0 normalizes to +0.0.
    with patch.object(coord, "async_finish_run", new_callable=AsyncMock) as mock_finish:
        await _handle_finish_run(
            hass,
            _call(
                hass,
                SERVICE_FINISH_RUN,
                {
                    "entity_id": status_eid,
                    CONF_NEXT_PHASE: GrowthPhase.CURING,
                    CONF_RUN_NOTES: "Jarred",
                    CONF_DRY_YIELD_GRAMS: -0.0,
                    CONF_SAVE_EXPORT: "false",
                },
            ),
        )
        mock_finish.assert_awaited_once()
        assert mock_finish.await_args is not None
        kwargs = mock_finish.await_args.kwargs
        assert kwargs["next_phase"] is GrowthPhase.CURING
        assert kwargs["notes"] == "Jarred"
        assert kwargs["save_export"] is False
        assert kwargs["dry_yield_grams"] == 0.0
        assert math.copysign(1.0, kwargs["dry_yield_grams"]) == 1.0

    # Direct rejections: non-post-harvest phase, bad yield, bad save_export, container notes.
    with patch.object(coord, "async_finish_run", new_callable=AsyncMock) as mock_finish:
        for bad_data in (
            {CONF_NEXT_PHASE: GrowthPhase.SEEDLING.value},
            {CONF_NEXT_PHASE: "unknown"},
            {CONF_NEXT_PHASE: 123},
            {CONF_DRY_YIELD_GRAMS: -1.0},
            {CONF_DRY_YIELD_GRAMS: 10000.5},
            {CONF_DRY_YIELD_GRAMS: True},
            {CONF_DRY_YIELD_GRAMS: float("nan")},
            {CONF_SAVE_EXPORT: "maybe"},
            {CONF_RUN_NOTES: ["bad"]},
        ):
            with pytest.raises(vol.Invalid):
                await _handle_finish_run(
                    hass,
                    _call(hass, SERVICE_FINISH_RUN, {"entity_id": status_eid, **bad_data}),
                )
        mock_finish.assert_not_awaited()


async def test_handle_update_run_metadata_unset_vs_none_and_archived(
    hass: HomeAssistant,
) -> None:
    """update_run_metadata distinguishes UNSET from explicit None and handles archived runs."""
    tent = await _setup_growbox(
        hass, entry_id="01KRAUT_META_1", name="Meta Service Tent", suffix="meta1"
    )
    status_eid = status_entity_id(hass, tent.entry_id)
    coord = tent.runtime_data.coordinator

    # Populate all metadata fields via direct handler with string/float coercions.
    first_resp = await _handle_update_run_metadata(
        hass,
        _call(
            hass,
            SERVICE_UPDATE_RUN_METADATA,
            {
                "entity_id": status_eid,
                ATTR_RUN_ID: "   ",
                CONF_RUN_NAME: "Winter Run",
                CONF_CULTIVAR: "Northern Lights",
                CONF_BREEDER: "Sensi",
                CONF_GENETICS_TYPE: GeneticsType.AUTOFLOWER.value,
                CONF_PLANT_COUNT: " 3 ",
                CONF_SUBSTRATE_NOTE: "Bio-Erde",
                CONF_DRY_YIELD_GRAMS: " 150.5 ",
                CONF_EXPECTED_HARVEST_DAY: 70.0,
                CONF_HARVEST_SLOT_PREFERENCE: HARVEST_SLOT_END_OF_DARK,
                CONF_HARVEST_READY_MARKED: "true",
            },
        ),
    )
    assert isinstance(first_resp, dict)
    assert set(first_resp.keys()) == {"runs", "run"}
    first_run = first_resp["run"]
    assert isinstance(first_run, dict)
    assert first_run["run_name"] == "Winter Run"
    assert first_run["plant_count"] == 3
    assert first_run["dry_yield_grams"] == 150.5
    assert first_run["expected_harvest_day"] == 70
    assert first_run["harvest_ready_marked"] is True

    # Omitted keys pass UNSET (keeping existing fields); explicit None clears ONLY supplied keys.
    with patch.object(
        coord, "async_update_run_metadata", wraps=coord.async_update_run_metadata
    ) as spy_update:
        clear_resp = await _handle_update_run_metadata(
            hass,
            _call(
                hass,
                SERVICE_UPDATE_RUN_METADATA,
                {
                    "entity_id": status_eid,
                    CONF_BREEDER: None,
                    CONF_PLANT_COUNT: None,
                    CONF_DRY_YIELD_GRAMS: None,
                    CONF_EXPECTED_HARVEST_DAY: None,
                    CONF_HARVEST_READY_MARKED: "false",
                },
            ),
        )
    assert spy_update.await_args is not None
    kwargs = spy_update.await_args.kwargs
    assert kwargs["run_id"] is None
    assert kwargs["run_name"] is UNSET
    assert kwargs["cultivar"] is UNSET
    assert kwargs["genetics_type"] is UNSET
    assert kwargs["substrate_note"] is UNSET
    assert kwargs["harvest_slot_preference"] is UNSET
    assert kwargs["breeder"] is None
    assert kwargs["plant_count"] is None
    assert kwargs["dry_yield_grams"] is None
    assert kwargs["expected_harvest_day"] is None
    assert kwargs["harvest_ready_marked"] is False

    assert isinstance(clear_resp, dict)
    cleared_run = clear_resp["run"]
    assert isinstance(cleared_run, dict)
    assert cleared_run["run_name"] == "Winter Run"
    assert cleared_run["cultivar"] == "Northern Lights"
    assert cleared_run["breeder"] is None
    assert cleared_run["plant_count"] is None
    assert cleared_run["dry_yield_grams"] is None
    assert cleared_run["expected_harvest_day"] is None
    assert cleared_run["harvest_ready_marked"] is False

    # Archive run-001 and start run-002; updating archived run-001 reports harvest_ready_marked=False.
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING, run_name="Run Two")
    coord.stored_state.harvest_ready_marked = True

    arch_resp = await _handle_update_run_metadata(
        hass,
        _call(
            hass,
            SERVICE_UPDATE_RUN_METADATA,
            {
                "entity_id": status_eid,
                ATTR_RUN_ID: "  run-001  ",
                CONF_RUN_NAME: "Archived Winter Run",
            },
        ),
    )
    assert isinstance(arch_resp, dict)
    arch_run = arch_resp["run"]
    assert isinstance(arch_run, dict)
    assert arch_run["run_id"] == "run-001"
    assert arch_run["run_name"] == "Archived Winter Run"
    assert arch_run["harvest_ready_marked"] is False


async def test_handle_update_run_metadata_multi_target_and_rejections(
    hass: HomeAssistant,
) -> None:
    """Multi-target metadata update omits singular 'run' key; invalid fields fail fast."""
    tent_z = await _setup_growbox(
        hass, entry_id="01KRAUT_META_Z", name="Meta Tent Z", suffix="metaz"
    )
    tent_a = await _setup_growbox(
        hass, entry_id="01KRAUT_META_A", name="Meta Tent A", suffix="metaa"
    )
    resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": "all",
            CONF_HARVEST_SLOT_PREFERENCE: HARVEST_SLOT_ANY_TIME,
            CONF_CULTIVAR: "Skunk #1",
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(resp, dict)
    assert set(resp.keys()) == {"runs"}
    runs_list = resp["runs"]
    assert isinstance(runs_list, list)
    assert [cast(dict[str, Any], item)["growbox"] for item in runs_list] == [
        "Meta Tent A",
        "Meta Tent Z",
    ]
    assert tent_a.runtime_data.coordinator.stored_state.current_run_metadata.cultivar == "Skunk #1"
    assert tent_z.runtime_data.coordinator.stored_state.current_run_metadata.cultivar == "Skunk #1"

    coord_a = tent_a.runtime_data.coordinator
    status_a = status_entity_id(hass, tent_a.entry_id)
    with patch.object(coord_a, "async_update_run_metadata", new_callable=AsyncMock) as mock_update:
        for bad_data in (
            {CONF_GENETICS_TYPE: None},
            {CONF_GENETICS_TYPE: "bogus"},
            {CONF_HARVEST_SLOT_PREFERENCE: None},
            {CONF_HARVEST_SLOT_PREFERENCE: "sunset"},
            {CONF_HARVEST_READY_MARKED: None},
            {CONF_HARVEST_READY_MARKED: "maybe"},
            {CONF_PLANT_COUNT: -1},
            {CONF_PLANT_COUNT: True},
            {CONF_DRY_YIELD_GRAMS: float("nan")},
            {CONF_EXPECTED_HARVEST_DAY: False},
            {CONF_EXPECTED_HARVEST_DAY: 10},
            {ATTR_RUN_ID: ["run-001"]},
            {CONF_RUN_NAME: {"nested": True}},
        ):
            with pytest.raises(vol.Invalid):
                await _handle_update_run_metadata(
                    hass,
                    _call(hass, SERVICE_UPDATE_RUN_METADATA, {"entity_id": status_a, **bad_data}),
                )
        mock_update.assert_not_awaited()


async def test_handle_export_dashboard_direct_formats_and_rejections(
    hass: HomeAssistant,
) -> None:
    """_handle_export_dashboard validates format/language and handles None/blank defaults."""
    await _setup_growbox(hass, entry_id="01KRAUT_DASH_1", name="Dash Tent", suffix="dash1")

    with patch(
        "custom_components.kraut_control.services.runs.build_dashboard_config",
        return_value={"title": "KrautControl", "views": []},
    ) as mock_build:
        yaml_resp = await _handle_export_dashboard(
            hass,
            _call(
                hass,
                SERVICE_EXPORT_DASHBOARD_CONFIG,
                {ATTR_FORMAT: None, ATTR_LANGUAGE: None},
            ),
        )
        assert isinstance(yaml_resp, dict)
        assert yaml_resp["format"] == "yaml"
        assert "title: KrautControl" in str(yaml_resp["yaml"])
        assert yaml_resp["dashboard"] == {"title": "KrautControl", "views": []}
        mock_build.assert_called_once_with(hass, language=None, include_settings=True)

    with patch(
        "custom_components.kraut_control.services.runs.build_dashboard_config",
        return_value={"title": "KrautControl", "views": []},
    ) as mock_build:
        json_resp = await _handle_export_dashboard(
            hass,
            _call(
                hass,
                SERVICE_EXPORT_DASHBOARD_CONFIG,
                {ATTR_FORMAT: "json", ATTR_LANGUAGE: "  de  "},
            ),
        )
        assert isinstance(json_resp, dict)
        assert set(json_resp.keys()) == {"format", "dashboard"}
        assert json_resp["format"] == "json"
        mock_build.assert_called_once_with(hass, language="de", include_settings=True)

    with patch(
        "custom_components.kraut_control.services.runs.build_dashboard_config",
        return_value={"views": []},
    ) as mock_build:
        await _handle_export_dashboard(
            hass,
            _call(hass, SERVICE_EXPORT_DASHBOARD_CONFIG, {ATTR_LANGUAGE: "   "}),
        )
        mock_build.assert_called_once_with(hass, language=None, include_settings=True)

    with patch(
        "custom_components.kraut_control.services.runs.build_dashboard_config"
    ) as mock_build:
        for bad_data in (
            {ATTR_FORMAT: "xml"},
            {ATTR_FORMAT: 123},
            {ATTR_FORMAT: True},
            {ATTR_LANGUAGE: 123},
            {ATTR_LANGUAGE: True},
            {ATTR_LANGUAGE: ["de"]},
            {ATTR_LANGUAGE: {"lang": "de"}},
        ):
            with pytest.raises(vol.Invalid):
                await _handle_export_dashboard(
                    hass, _call(hass, SERVICE_EXPORT_DASHBOARD_CONFIG, bad_data)
                )
        mock_build.assert_not_called()


def test_export_run_label_fallback_chain() -> None:
    """_export_run_label prefers display_name, then run_name, then run_id, else run_selection."""
    empty_payload = cast(ExportPayload, {"runs": []})
    assert _export_run_label(empty_payload, "all") == "all"

    multi_payload = cast(ExportPayload, {"runs": [{"run_id": "run-001"}, {"run_id": "run-002"}]})
    assert _export_run_label(multi_payload, "all") == "all"

    with_display = cast(
        ExportPayload,
        {"runs": [{"display_name": "  Spring #1  ", "run_name": "Raw", "run_id": "run-001"}]},
    )
    assert _export_run_label(with_display, "latest") == "Spring #1"

    with_name = cast(
        ExportPayload,
        {"runs": [{"display_name": "   ", "run_name": "Fallback Name", "run_id": "run-001"}]},
    )
    assert _export_run_label(with_name, "latest") == "Fallback Name"

    with_id = cast(
        ExportPayload,
        {"runs": [{"display_name": "", "run_name": None, "run_id": "run-003"}]},
    )
    assert _export_run_label(with_id, "latest") == "run-003"

    all_blank = cast(
        ExportPayload,
        {"runs": [{"display_name": "", "run_name": "  ", "run_id": ""}]},
    )
    assert _export_run_label(all_blank, "current") == "current"


async def test_handle_export_run_data_inline_save_timelapse_and_errors(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """_handle_export_run_data validates options, handles save/timelapse flags, and translates errors."""
    hass.config.config_dir = str(tmp_path)
    tent = await _setup_growbox(
        hass, entry_id="01KRAUT_EXP_1", name="Export Service Tent", suffix="exp1"
    )
    status_eid = status_entity_id(hass, tent.entry_id)
    coord = tent.runtime_data.coordinator

    # Direct call with explicit None values defaults safely; inline mode disables disk timelapse.
    with (
        patch.object(coord, "async_notify_journal_updated") as mock_notify,
        patch(
            "custom_components.kraut_control.services.runs.async_build_growbox_export",
            wraps=async_build_growbox_export,
        ) as spy_build,
    ):
        inline_json = await _handle_export_run_data(
            hass,
            _call(
                hass,
                SERVICE_EXPORT_RUN_DATA,
                {
                    "entity_id": status_eid,
                    ATTR_RUN_SELECTION: None,
                    ATTR_FORMAT: None,
                    ATTR_INCLUDE_STATISTICS: None,
                    ATTR_STATISTICS_RESOLUTION: None,
                    ATTR_INCLUDE_TIMELAPSE: None,
                    ATTR_SAVE_TO_FILE: "false",
                },
            ),
        )
    assert isinstance(inline_json, dict)
    assert set(inline_json.keys()) == {"format", "run_selection", "growboxes"}
    assert inline_json["format"] == EXPORT_FORMAT_JSON
    assert inline_json["run_selection"] == RUN_SELECTION_LATEST
    assert spy_build.await_args is not None
    assert spy_build.await_args.kwargs["include_statistics"] is True
    assert spy_build.await_args.kwargs["statistics_resolution"] == STATISTICS_RESOLUTION_DAY
    assert spy_build.await_args.kwargs["include_timelapse"] is False
    mock_notify.assert_not_called()

    # Save Markdown with include_timelapse=True triggers file write and journal notification.
    with patch.object(coord, "async_notify_journal_updated") as mock_notify:
        saved_md = await _handle_export_run_data(
            hass,
            _call(
                hass,
                SERVICE_EXPORT_RUN_DATA,
                {
                    "entity_id": status_eid,
                    ATTR_RUN_SELECTION: "  current  ",
                    ATTR_FORMAT: EXPORT_FORMAT_MARKDOWN,
                    ATTR_INCLUDE_STATISTICS: "false",
                    ATTR_STATISTICS_RESOLUTION: STATISTICS_RESOLUTION_HOUR,
                    ATTR_INCLUDE_TIMELAPSE: "true",
                    ATTR_SAVE_TO_FILE: "true",
                },
            ),
        )
    assert isinstance(saved_md, dict)
    assert saved_md["format"] == EXPORT_FORMAT_MARKDOWN
    assert saved_md["run_selection"] == "current"
    assert isinstance(saved_md["content"], str)
    saved_paths = saved_md["saved_paths"]
    assert isinstance(saved_paths, list)
    assert len(saved_paths) == 1
    assert await hass.async_add_executor_job(Path(str(saved_paths[0])).exists)
    mock_notify.assert_called_once()

    # Save JSON with include_timelapse="false" writes file WITHOUT notifying journal subscribers.
    with patch.object(coord, "async_notify_journal_updated") as mock_notify:
        saved_no_tl = await _handle_export_run_data(
            hass,
            _call(
                hass,
                SERVICE_EXPORT_RUN_DATA,
                {
                    "entity_id": status_eid,
                    ATTR_RUN_SELECTION: "   ",
                    ATTR_FORMAT: EXPORT_FORMAT_JSON,
                    ATTR_INCLUDE_STATISTICS: "false",
                    ATTR_STATISTICS_RESOLUTION: STATISTICS_RESOLUTION_DAY,
                    ATTR_INCLUDE_TIMELAPSE: "false",
                    ATTR_SAVE_TO_FILE: "yes",
                },
            ),
        )
    assert isinstance(saved_no_tl, dict)
    assert saved_no_tl["run_selection"] == RUN_SELECTION_LATEST
    assert "content" not in saved_no_tl
    assert len(cast(list[str], saved_no_tl["saved_paths"])) == 1
    mock_notify.assert_not_called()

    # Unknown run_selection translates KeyError into ServiceValidationError(run_not_found).
    with pytest.raises(ServiceValidationError) as err_info:
        await _handle_export_run_data(
            hass,
            _call(
                hass,
                SERVICE_EXPORT_RUN_DATA,
                {"entity_id": status_eid, ATTR_RUN_SELECTION: "  run-999  "},
            ),
        )
    assert err_info.value.translation_domain == DOMAIN
    assert err_info.value.translation_key == "run_not_found"
    assert err_info.value.translation_placeholders == {"run_id": "run-999"}


@pytest.mark.parametrize(
    "bad_payload",
    [
        {ATTR_RUN_SELECTION: True},
        {ATTR_RUN_SELECTION: 123},
        {ATTR_RUN_SELECTION: ["latest"]},
        {ATTR_FORMAT: "csv"},
        {ATTR_FORMAT: 123},
        {ATTR_STATISTICS_RESOLUTION: "minute"},
        {ATTR_STATISTICS_RESOLUTION: 123},
        {ATTR_INCLUDE_STATISTICS: "maybe"},
        {ATTR_INCLUDE_TIMELAPSE: "maybe"},
        {ATTR_SAVE_TO_FILE: "maybe"},
    ],
)
async def test_handle_export_run_data_direct_rejects_invalid_inputs(
    hass: HomeAssistant,
    bad_payload: dict[str, Any],
) -> None:
    """Direct _handle_export_run_data rejects invalid options before invoking the export builder."""
    entry = await _setup_growbox(
        hass, entry_id="01KRAUT_EXP_BAD", name="Bad Export Tent", suffix="expbad"
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    with patch(
        "custom_components.kraut_control.services.runs.async_build_growbox_export",
        new_callable=AsyncMock,
    ) as mock_build:
        with pytest.raises(vol.Invalid):
            await _handle_export_run_data(
                hass, _call(hass, SERVICE_EXPORT_RUN_DATA, {"entity_id": status_eid, **bad_payload})
            )
        mock_build.assert_not_awaited()


async def test_handle_reset_carbon_filter_wear_multi_target(hass: HomeAssistant) -> None:
    """reset_carbon_filter_wear resets wear counters across targeted growboxes in order."""
    tent_z = await _setup_growbox(
        hass, entry_id="01KRAUT_FILT_Z", name="Filter Tent Z", suffix="filtz"
    )
    tent_a = await _setup_growbox(
        hass, entry_id="01KRAUT_FILT_A", name="Filter Tent A", suffix="filta"
    )
    order: list[str] = []

    def _recorder(entry_id: str) -> AsyncMock:
        async def _record() -> float:
            order.append(entry_id)
            return 0.0

        return AsyncMock(side_effect=_record)

    with (
        patch.object(
            tent_a.runtime_data.coordinator,
            "async_reset_carbon_filter_wear",
            _recorder(tent_a.entry_id),
        ),
        patch.object(
            tent_z.runtime_data.coordinator,
            "async_reset_carbon_filter_wear",
            _recorder(tent_z.entry_id),
        ),
    ):
        await _handle_reset_carbon_filter_wear(
            hass, _call(hass, SERVICE_RESET_CARBON_FILTER_WEAR, {"entity_id": "all"})
        )
    assert order == [tent_a.entry_id, tent_z.entry_id]


async def test_handle_set_phase_plan_direct_multi_target_and_rejections(
    hass: HomeAssistant,
) -> None:
    """set_phase_plan validates PLAN_PHASES keys, bounds, reset flag, and response shape."""
    tent_z = await _setup_growbox(
        hass, entry_id="01KRAUT_PLAN_Z", name="Plan Tent Z", suffix="planz"
    )
    tent_a = await _setup_growbox(
        hass, entry_id="01KRAUT_PLAN_A", name="Plan Tent A", suffix="plana"
    )
    status_a = status_entity_id(hass, tent_a.entry_id)
    coord_a = tent_a.runtime_data.coordinator

    # Direct single-target call: "false" does NOT reset, whole float & numeric string coerce cleanly.
    single_resp = await _handle_set_phase_plan(
        hass,
        _call(
            hass,
            SERVICE_SET_PHASE_PLAN,
            {
                "entity_id": status_a,
                "exclude": {"area_id": "unused_area"},
                "seedling": 10.0,
                "drying": " 12 ",
                ATTR_RESET_TO_DEFAULTS: "false",
            },
        ),
    )
    assert isinstance(single_resp, dict)
    assert set(single_resp.keys()) == {"plans", "plan"}
    single_plan = cast(dict[str, Any], single_resp["plan"])
    assert single_plan["growbox"] == "Plan Tent A"
    assert single_plan["phase_plan"]["seedling"] == 10
    assert single_plan["phase_plan"]["drying"] == 12
    assert set(single_plan["phase_plan"].keys()) == {phase.value for phase in PLAN_PHASES}

    # Direct reset_to_defaults="yes" clears custom plan overrides.
    await _handle_set_phase_plan(
        hass,
        _call(
            hass,
            SERVICE_SET_PHASE_PLAN,
            {"entity_id": status_a, ATTR_RESET_TO_DEFAULTS: "yes"},
        ),
    )
    assert coord_a.stored_state.current_run_phase_plan == {}

    # Multi-target response returns ordered 'plans' list without singular 'plan' key.
    multi_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_PLAN,
        {"entity_id": "all", "early_veg": 20},
        blocking=True,
        return_response=True,
    )
    assert isinstance(multi_resp, dict)
    assert set(multi_resp.keys()) == {"plans"}
    plans = cast(list[dict[str, Any]], multi_resp["plans"])
    assert [item["growbox"] for item in plans] == ["Plan Tent A", "Plan Tent Z"]
    assert all(item["phase_plan"]["early_veg"] == 20 for item in plans)
    assert tent_z.runtime_data.coordinator.stored_state.current_run_phase_plan == {"early_veg": 20}

    # Direct rejections: unsupported phase keys (e.g. curing), unknown keys, bad day counts/flags.
    with patch.object(coord_a, "async_set_phase_plan", new_callable=AsyncMock) as mock_plan:
        for bad_data in (
            {"curing": 14},
            {"unknown_key": 7},
            {"early_veg": 0},
            {"early_veg": 366},
            {"early_veg": 7.5},
            {"early_veg": True},
            {"early_veg": None},
            {"early_veg": float("nan")},
            {ATTR_RESET_TO_DEFAULTS: "maybe"},
        ):
            with pytest.raises(vol.Invalid):
                await _handle_set_phase_plan(
                    hass,
                    _call(hass, SERVICE_SET_PHASE_PLAN, {"entity_id": status_a, **bad_data}),
                )
        mock_plan.assert_not_awaited()


async def test_mother_run_start_validation_lineage_enrichment_and_metadata_updates(
    hass: HomeAssistant,
) -> None:
    """Start/update mother runs, reject non-veg starts, auto-enrich lineage, and clear fields."""
    mother_entry = await _setup_growbox(
        hass, entry_id="01KRAUT_MOTHER_1", name="Mother Tent", suffix="m1"
    )
    clone_entry = await _setup_growbox(
        hass, entry_id="01KRAUT_CLONE_1", name="Clone Tent", suffix="c1"
    )
    mother_status = status_entity_id(hass, mother_entry.entry_id)
    clone_status = status_entity_id(hass, clone_entry.entry_id)
    mother_coord = mother_entry.runtime_data.coordinator
    clone_coord = clone_entry.runtime_data.coordinator

    # Seed custom phase plan on mother tent; starting as mother clears it even with keep_phase_plan.
    mother_coord.stored_state.current_run_phase_plan = {"early_veg": 22}
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {
            "entity_id": mother_status,
            CONF_RUN_TYPE: RunType.MOTHER.value,
            CONF_CULTIVAR: "Super Lemon Haze",
            ATTR_KEEP_PHASE_PLAN: True,
        },
        blocking=True,
    )
    assert mother_coord.stored_state.active_phase is GrowthPhase.EARLY_VEG
    assert mother_coord.stored_state.current_run_metadata.run_type == RunType.MOTHER.value
    assert mother_coord.stored_state.current_run_phase_plan == {}
    assert mother_coord.stored_state.current_run_metadata.expected_harvest_day is None

    # Starting a mother run in a flowering or post-harvest phase is rejected.
    for bad_phase in (
        GrowthPhase.STRETCH.value,
        GrowthPhase.EARLY_FLOWER.value,
        GrowthPhase.LATE_FLOWER.value,
        GrowthPhase.DRYING.value,
        GrowthPhase.CURING.value,
    ):
        with pytest.raises(ServiceValidationError) as exc_info:
            await hass.services.async_call(
                DOMAIN,
                SERVICE_START_NEW_RUN,
                {
                    "entity_id": mother_status,
                    CONF_RUN_TYPE: RunType.MOTHER.value,
                    CONF_INITIAL_PHASE: bad_phase,
                },
                blocking=True,
            )
        assert exc_info.value.translation_key == "invalid_mother_initial_phase"

    # Starting a clone run in propagation with source_mother_entry_id auto-fills run_id & label.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {
            "entity_id": clone_status,
            CONF_INITIAL_PHASE: GrowthPhase.PROPAGATION.value,
            CONF_SOURCE_MOTHER_ENTRY_ID: mother_entry.entry_id,
        },
        blocking=True,
    )
    assert clone_coord.stored_state.active_phase is GrowthPhase.PROPAGATION
    clone_meta = clone_coord.stored_state.current_run_metadata
    assert clone_meta.run_type == RunType.STANDARD.value
    assert clone_meta.source_mother_entry_id == mother_entry.entry_id
    assert clone_meta.source_mother_run_id == mother_coord.stored_state.current_run_id
    assert clone_meta.source_mother_label == "Mother Tent · Super Lemon Haze"

    # Archiving preserves run_type & lineage metadata on the archived summary.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {
            "entity_id": clone_status,
            CONF_SOURCE_MOTHER_ENTRY_ID: "missing_entry_id",
            CONF_SOURCE_MOTHER_RUN_ID: "run-099",
            CONF_SOURCE_MOTHER_LABEL: "External Mother",
        },
        blocking=True,
    )
    assert clone_coord.stored_state.active_phase.value == GrowthPhase.SEEDLING.value
    assert clone_coord.stored_state.run_history
    archived_meta = clone_coord.stored_state.run_history[-1].metadata
    assert archived_meta.source_mother_entry_id == mother_entry.entry_id
    assert archived_meta.source_mother_label == "Mother Tent · Super Lemon Haze"
    # Unloaded/missing mother entry still saves supplied IDs/label cleanly.
    cur_meta = clone_coord.stored_state.current_run_metadata
    assert cur_meta.source_mother_entry_id == "missing_entry_id"
    assert cur_meta.source_mother_run_id == "run-099"
    assert cur_meta.source_mother_label == "External Mother"

    # update_run_metadata: clear lineage with empty string / None, then re-link & auto-enrich.
    cleared_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": clone_status,
            CONF_SOURCE_MOTHER_ENTRY_ID: "",
            CONF_SOURCE_MOTHER_RUN_ID: None,
            CONF_SOURCE_MOTHER_LABEL: "",
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(cleared_resp, dict)
    cleared_run = cast(dict[str, Any], cleared_resp["run"])
    assert cleared_run["source_mother_entry_id"] is None
    assert cleared_run["source_mother_run_id"] is None
    assert cleared_run["source_mother_label"] is None

    # Auto-enrich on update_run_metadata when source_mother_entry_id matches a loaded entry.
    linked_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": clone_status,
            CONF_SOURCE_MOTHER_ENTRY_ID: mother_entry.entry_id,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(linked_resp, dict)
    linked_run = cast(dict[str, Any], linked_resp["run"])
    assert linked_run["source_mother_entry_id"] == mother_entry.entry_id
    assert linked_run["source_mother_run_id"] == mother_coord.stored_state.current_run_id
    assert linked_run["source_mother_label"] == "Mother Tent · Super Lemon Haze"

    # Explicit source_mother_run_id/label are preserved even when mother entry is loaded.
    explicit_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": clone_status,
            CONF_SOURCE_MOTHER_ENTRY_ID: mother_entry.entry_id,
            CONF_SOURCE_MOTHER_RUN_ID: "run-custom-007",
            CONF_SOURCE_MOTHER_LABEL: "Custom Mother Label",
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(explicit_resp, dict)
    explicit_run = cast(dict[str, Any], explicit_resp["run"])
    assert explicit_run["source_mother_run_id"] == "run-custom-007"
    assert explicit_run["source_mother_label"] == "Custom Mother Label"

    # Switching active run to mother clears harvest readiness, slot state, and phase plan.
    clone_coord.stored_state.current_run_phase_plan = {"seedling": 12}
    clone_coord.stored_state.harvest_ready_marked = True
    clone_coord.stored_state.harvest_slot_fired_at = datetime(2026, 6, 1, tzinfo=UTC)
    clone_coord.stored_state.harvest_slot_active_window_end = datetime(2026, 6, 2, tzinfo=UTC)
    switched_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": clone_status,
            CONF_RUN_TYPE: RunType.MOTHER.value,
            CONF_EXPECTED_HARVEST_DAY: 63,
            CONF_HARVEST_READY_MARKED: True,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(switched_resp, dict)
    switched_run = cast(dict[str, Any], switched_resp["run"])
    assert switched_run["run_type"] == RunType.MOTHER.value
    assert switched_run["expected_harvest_day"] is None
    assert clone_coord.stored_state.harvest_ready_marked is False
    assert clone_coord.stored_state.harvest_slot_fired_at is None
    assert clone_coord.stored_state.harvest_slot_active_window_end is None
    assert clone_coord.stored_state.current_run_phase_plan == {}

    # Editing an archived run's run_type and lineage works without mutating active run.
    arch_id = clone_coord.stored_state.run_history[-1].run_id
    arch_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": clone_status,
            ATTR_RUN_ID: arch_id,
            CONF_RUN_TYPE: RunType.MOTHER.value,
            CONF_SOURCE_MOTHER_LABEL: "Archived Lineage Label",
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(arch_resp, dict)
    arch_run = cast(dict[str, Any], arch_resp["run"])
    assert arch_run["run_type"] == RunType.MOTHER.value
    assert arch_run["source_mother_label"] == "Archived Lineage Label"


async def test_mother_lifecycle_guards_and_lineage_integrity(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Enforce mother phase/finish/plan/metadata guards, self-link checks, and lineage resets."""
    from custom_components.kraut_control.const import (
        CONF_BASE_PHASE,
        CONF_RECIPE_NAME,
        MAX_LINEAGE_TEXT_LENGTH,
        SUBENTRY_TYPE_PHASE_RECIPE,
    )
    from custom_components.kraut_control.engine import MOTHER_ALLOWED_PHASES
    from custom_components.kraut_control.services.runs import (
        START_NEW_RUN_SCHEMA,
        UPDATE_RUN_METADATA_SCHEMA,
    )

    freezer.move_to("2026-06-20T12:00:00+00:00")
    mother_entry = await _setup_growbox(
        hass,
        entry_id="01MOTHER_GUARD_01",
        name="Mother Guard Tent",
        suffix="mg1",
        initial_phase=GrowthPhase.EARLY_VEG.value,
    )
    clone_entry = await _setup_growbox(
        hass,
        entry_id="01CLONE_GUARD_02",
        name="Clone Guard Tent",
        suffix="cg2",
        initial_phase=GrowthPhase.EARLY_VEG.value,
    )
    # Add one vegetative and one flowering custom recipe to the mother tent.
    hass.config_entries.async_add_subentry(
        mother_entry,
        ConfigSubentry(
            data=MappingProxyType(
                {
                    CONF_RECIPE_NAME: "Mother Veg Recipe",
                    CONF_BASE_PHASE: GrowthPhase.LATE_VEG.value,
                }
            ),
            subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
            title="Mother Veg Recipe",
            unique_id="rec_veg_mother",
            subentry_id="rec_veg_id",
        ),
    )
    hass.config_entries.async_add_subentry(
        mother_entry,
        ConfigSubentry(
            data=MappingProxyType(
                {
                    CONF_RECIPE_NAME: "Flower Recipe",
                    CONF_BASE_PHASE: GrowthPhase.EARLY_FLOWER.value,
                }
            ),
            subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
            title="Flower Recipe",
            unique_id="rec_flower_mother",
            subentry_id="rec_flower_id",
        ),
    )
    mother_coord = mother_entry.runtime_data.coordinator
    clone_coord = clone_entry.runtime_data.coordinator
    mother_status = status_entity_id(hass, mother_entry.entry_id)
    clone_status = status_entity_id(hass, clone_entry.entry_id)

    await mother_coord.async_start_new_run(run_type="mother", cultivar="White Widow")

    # 1) available_phase_options filters to vegetative phases + veg custom recipes.
    mother_opts = mother_coord.available_phase_options()
    assert set(mother_opts) == {p.value for p in MOTHER_ALLOWED_PHASES} | {"recipe:rec_veg_id"}
    assert "recipe:rec_flower_id" not in mother_opts

    # 2) async_select_phase_option rejects non-vegetative phases and flowering recipes.
    for bad_opt in (
        GrowthPhase.EARLY_FLOWER.value,
        GrowthPhase.DRYING.value,
        "recipe:rec_flower_id",
    ):
        with pytest.raises(ServiceValidationError) as phase_err:
            await mother_coord.async_select_phase_option(bad_opt)
        assert phase_err.value.translation_key == "invalid_mother_phase_transition"
    await mother_coord.async_select_phase_option("recipe:rec_veg_id")
    assert mother_coord.stored_state.active_phase is GrowthPhase.LATE_VEG

    # Non-vegetative forced state is still preserved in available_phase_options for HA stability.
    mother_coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    mother_coord.stored_state.custom_recipe_subentry_id = None
    assert GrowthPhase.EARLY_FLOWER.value in mother_coord.available_phase_options()
    mother_coord.stored_state.active_phase = GrowthPhase.LATE_VEG

    # 3) finish_run and set_phase_plan are blocked on active mother runs.
    with pytest.raises(ServiceValidationError) as finish_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_FINISH_RUN,
            {"entity_id": mother_status},
            blocking=True,
        )
    assert finish_err.value.translation_key == "cannot_finish_mother_run"

    with pytest.raises(ServiceValidationError) as plan_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_SET_PHASE_PLAN,
            {"entity_id": mother_status, "early_veg": 20},
            blocking=True,
        )
    assert plan_err.value.translation_key == "cannot_set_phase_plan_mother"

    # 4) update_run_metadata rejects converting active flowering or post-harvest run to mother.
    await clone_coord.async_select_phase_option(GrowthPhase.EARLY_FLOWER.value)
    with pytest.raises(ServiceValidationError) as flower_mom_err:
        await clone_coord.async_update_run_metadata(run_type=RunType.MOTHER.value)
    assert flower_mom_err.value.translation_key == "invalid_mother_initial_phase"

    await clone_coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    with pytest.raises(ServiceValidationError) as drying_mom_err:
        await clone_coord.async_update_run_metadata(run_type=RunType.MOTHER.value)
    assert drying_mom_err.value.translation_key == "invalid_mother_initial_phase"

    # Also reject if active_phase is vegetative but current_already_archived is True.
    clone_coord.stored_state.active_phase = GrowthPhase.EARLY_VEG
    with pytest.raises(ServiceValidationError) as archived_mom_err:
        await clone_coord.async_update_run_metadata(run_type=RunType.MOTHER.value)
    assert archived_mom_err.value.translation_key == "invalid_mother_initial_phase"

    # 5) Self-linking is rejected on both start_new_run and update_run_metadata.
    with pytest.raises(ServiceValidationError) as self_start_err:
        await clone_coord.async_start_new_run(source_mother_entry_id=clone_entry.entry_id)
    assert self_start_err.value.translation_key == "invalid_self_mother_lineage"

    await clone_coord.async_start_new_run(initial_phase=GrowthPhase.PROPAGATION)
    with pytest.raises(ServiceValidationError) as self_upd_err:
        await clone_coord.async_update_run_metadata(source_mother_entry_id=clone_entry.entry_id)
    assert self_upd_err.value.translation_key == "invalid_self_mother_lineage"

    # 6) Auto-enrichment only fires when referenced loaded entry is actively a mother.
    non_mother = await _setup_growbox(
        hass,
        entry_id="01STD_NOT_MOTHER",
        name="Standard Flower Tent",
        suffix="snm",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
    )
    _, meta_non_mom, _ = await clone_coord.async_update_run_metadata(
        source_mother_entry_id=non_mother.entry_id,
    )
    assert meta_non_mom.source_mother_entry_id == non_mother.entry_id
    assert meta_non_mom.source_mother_run_id is None
    assert meta_non_mom.source_mother_label is None

    # Link to real active mother -> auto-enriches run_id and label.
    _, meta_linked, _ = await clone_coord.async_update_run_metadata(
        source_mother_entry_id=mother_entry.entry_id,
    )
    assert meta_linked.source_mother_run_id == mother_coord.stored_state.current_run_id
    assert meta_linked.source_mother_label == "Mother Guard Tent · White Widow"

    # Re-submitting unchanged entry_id with omitted run_id/label preserves existing metadata.
    _, meta_same, _ = await clone_coord.async_update_run_metadata(
        source_mother_entry_id=mother_entry.entry_id,
    )
    assert meta_same.source_mother_run_id == mother_coord.stored_state.current_run_id
    assert meta_same.source_mother_label == "Mother Guard Tent · White Widow"

    # Switching to an unloaded/external entry_id clears omitted run_id/label (no bleed-over).
    _, meta_switched, _ = await clone_coord.async_update_run_metadata(
        source_mother_entry_id="external_mother_xyz",
    )
    assert meta_switched.source_mother_entry_id == "external_mother_xyz"
    assert meta_switched.source_mother_run_id is None
    assert meta_switched.source_mother_label is None

    # Re-submitting the same unloaded entry_id preserves explicit run_id/label without clearing.
    await clone_coord.async_update_run_metadata(
        source_mother_entry_id="external_mother_xyz",
        source_mother_run_id="ext-run-1",
        source_mother_label="Ext Mother",
    )
    _, meta_same_ext, _ = await clone_coord.async_update_run_metadata(
        source_mother_entry_id="external_mother_xyz",
    )
    assert meta_same_ext.source_mother_run_id == "ext-run-1"
    assert meta_same_ext.source_mother_label == "Ext Mother"

    # Re-link then clear source_mother_entry_id=None -> clears omitted run_id & label too.
    await clone_coord.async_update_run_metadata(source_mother_entry_id=mother_entry.entry_id)
    _, meta_cleared, _ = await clone_coord.async_update_run_metadata(
        source_mother_entry_id=None,
    )
    assert meta_cleared.source_mother_entry_id is None
    assert meta_cleared.source_mother_run_id is None
    assert meta_cleared.source_mother_label is None

    # 7) Lineage 128-char cap is enforced consistently at schema and runtime boundaries.
    too_long = "x" * (MAX_LINEAGE_TEXT_LENGTH + 1)
    for field_key in (
        CONF_SOURCE_MOTHER_ENTRY_ID,
        CONF_SOURCE_MOTHER_RUN_ID,
        CONF_SOURCE_MOTHER_LABEL,
    ):
        with pytest.raises(vol.Invalid):
            START_NEW_RUN_SCHEMA({"entity_id": clone_status, field_key: too_long})
        with pytest.raises(vol.Invalid):
            UPDATE_RUN_METADATA_SCHEMA({"entity_id": clone_status, field_key: too_long})

    # Runtime auto-enriched label truncates cleanly to MAX_LINEAGE_TEXT_LENGTH.
    await mother_coord.async_update_run_metadata(cultivar="C" * 160)
    _, meta_trunc, _ = await clone_coord.async_update_run_metadata(
        source_mother_entry_id=mother_entry.entry_id,
    )
    assert meta_trunc.source_mother_label is not None
    assert len(meta_trunc.source_mother_label) <= MAX_LINEAGE_TEXT_LENGTH
