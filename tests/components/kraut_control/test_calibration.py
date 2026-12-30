"""Unit and integration tests for temperature and humidity sensor calibration offsets."""

from __future__ import annotations

import math
from datetime import UTC, date, datetime, timedelta
from types import MappingProxyType
from typing import Any, cast

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import Event, HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import Unauthorized

from custom_components.kraut_control import diagnostics
from custom_components.kraut_control.advisors.ai.context import build_live_context_markdown
from custom_components.kraut_control.advisors.ai.history import AI_SECTION_LIVE_CLIMATE
from custom_components.kraut_control.calibration import (
    SensorCalibrationEntry,
    apply_sensor_calibration,
    calibration_age_days,
    calibration_offset_bounds,
    collect_calibratable_sensor_ids,
    is_calibration_due,
    normalize_calibration_date,
    normalize_sensor_calibrations,
    prune_sensor_calibrations,
    resolve_sensor_calibration,
    salt_equilibrium_rh_pct,
    validate_calibration_offset,
)
from custom_components.kraut_control.const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_TEMP_SENSORS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
    SENSOR_CALIBRATION_MAX_RH_OFFSET_PCT,
    SENSOR_CALIBRATION_MAX_TEMP_OFFSET_C,
    SENSOR_CALIBRATION_MIN_RH_OFFSET_PCT,
    SENSOR_CALIBRATION_MIN_TEMP_OFFSET_C,
    SENSOR_CALIBRATION_REMINDER_DAYS,
    SHARED_LUNG_ROOM_NEW,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.frontend import async_setup_frontend
from custom_components.kraut_control.frontend.calibration_sensors import (
    build_calibration_sensor_infos,
    collect_bound_calibration_sensors,
    format_calibration_offset_label,
    iter_clean_sensor_ids,
    live_entry_coordinator,
)
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_CURING_OVERVIEW,
    WS_TYPE_FIELD_GUIDE_CONFIG,
    WS_TYPE_SET_SENSOR_CALIBRATION,
    WS_TYPE_SETTINGS_CATALOG,
)
from custom_components.kraut_control.frontend.widgets.calibration import (
    async_set_sensor_calibration_action,
)
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.repairs.flows import (
    RebindMissingEntityRepairFlow,
    _mutate_entity_in_mapping,
)
from custom_components.kraut_control.settings_catalog import SettingValidationError

from ._helpers import FakeWsConnection, create_tent


async def _setup_tent(
    hass: HomeAssistant,
    name: str,
    *,
    temp_sensor: str,
    humidity_sensor: str,
    options: dict[str, Any] | None = None,
) -> Any:
    """Create and load a growbox config entry with explicit temp/humidity sensors."""
    entry = await create_tent(hass, name)
    hass.config_entries.async_update_entry(
        entry,
        data={
            **entry.data,
            CONF_TEMP_SENSORS: [temp_sensor],
            CONF_HUMIDITY_SENSORS: [humidity_sensor],
        },
        options={**entry.options, **(options or {})},
    )
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def _call_ws(
    hass: HomeAssistant,
    msg: dict[str, Any],
    *,
    is_admin: bool = True,
) -> dict[str, Any]:
    """Invoke a registered WebSocket command and return the raw response frame."""
    handler, schema = hass.data["websocket_api"][msg["type"]]
    conn = FakeWsConnection(is_admin=is_admin, user_id="admin" if is_admin else "viewer")
    validated = schema(msg)
    handler(hass, cast(websocket_api.ActiveConnection, conn), validated)
    await hass.async_block_till_done()
    assert conn.last, f"WS command {msg['type']} produced no response"
    return conn.last


async def _attach_lung_room(
    hass: HomeAssistant,
    entry: Any,
    *,
    room_name: str,
    temp_sensors: list[str],
    humidity_sensors: list[str],
    share_with_entry: Any | None = None,
) -> None:
    """Attach a Lung-Room subentry to ``entry`` (sharing with ``share_with_entry`` if given)."""
    flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": "user"},
    )
    if share_with_entry is not None:
        source_sub = next(
            sub
            for sub in share_with_entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
        )
        res = await hass.config_entries.subentries.async_configure(
            str(flow["flow_id"]),
            {CONF_SHARED_LUNG_ROOM_SOURCE: f"{share_with_entry.entry_id}:{source_sub.subentry_id}"},
        )
        assert res["type"] is FlowResultType.CREATE_ENTRY, res
        await hass.async_block_till_done()
        return

    if flow.get("step_id") == "choose_source" or (
        (schema := flow.get("data_schema")) is not None
        and CONF_SHARED_LUNG_ROOM_SOURCE in {str(k) for k in schema.schema}
    ):
        flow = await hass.config_entries.subentries.async_configure(
            str(flow["flow_id"]),
            {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
        )
    res = await hass.config_entries.subentries.async_configure(
        str(flow["flow_id"]),
        {
            CONF_ROOM_NAME: room_name,
            CONF_ROOM_TEMP_SENSORS: temp_sensors,
            CONF_ROOM_HUMIDITY_SENSORS: humidity_sensors,
        },
    )
    assert res["type"] is FlowResultType.CREATE_ENTRY, res
    await hass.async_block_till_done()


def test_calibration_bounds_validation_and_dates() -> None:
    """Verify offset bounds, validation, negative-zero collapse, and strict ISO date parsing."""
    assert calibration_offset_bounds("temp") == (
        SENSOR_CALIBRATION_MIN_TEMP_OFFSET_C,
        SENSOR_CALIBRATION_MAX_TEMP_OFFSET_C,
    )
    assert calibration_offset_bounds("rh") == (
        SENSOR_CALIBRATION_MIN_RH_OFFSET_PCT,
        SENSOR_CALIBRATION_MAX_RH_OFFSET_PCT,
    )

    assert validate_calibration_offset(-5.0, metric="temp") == -5.0
    assert validate_calibration_offset(5.0, metric="temp") == 5.0
    assert validate_calibration_offset(1.236, metric="temp") == 1.24
    assert validate_calibration_offset(-0.0, metric="temp") == 0.0
    assert math.copysign(1.0, validate_calibration_offset(-0.0, metric="temp")) == 1.0
    assert validate_calibration_offset(-15, metric="rh") == -15.0
    assert validate_calibration_offset(15.0, metric="rh") == 15.0

    bad_vals: tuple[object, ...] = (
        None,
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        "1.5",
        [],
        {},
    )
    for bad_val in bad_vals:
        with pytest.raises(ValueError):
            validate_calibration_offset(bad_val, metric="temp")
    for oob_temp in (-5.01, 5.01, 10.0):
        with pytest.raises(ValueError):
            validate_calibration_offset(oob_temp, metric="temp")
    for oob_rh in (-15.01, 15.01, -20.0):
        with pytest.raises(ValueError):
            validate_calibration_offset(oob_rh, metric="rh")

    assert normalize_calibration_date("2026-06-15") == "2026-06-15"
    assert normalize_calibration_date(" 2024-02-29 ") == "2024-02-29"
    for bad_date in (
        None,
        "",
        "   ",
        12345,
        "2026-02-30",
        "2025-02-29",
        "2026-6-5",
        "2026/06/15",
        "2026-06-15T10:00:00",
        "٢٠٢٦-٠٦-١٥",
    ):
        assert normalize_calibration_date(bad_date) is None


def test_normalize_resolve_and_apply_calibration_safety() -> None:
    """Verify tolerant normalization, case-insensitive lookup, clamping, and fault preservation."""
    assert normalize_sensor_calibrations(None) == {}
    assert normalize_sensor_calibrations(["not", "a", "mapping"]) == {}

    normalized = normalize_sensor_calibrations(
        {
            "  ": {"offset": 1.0},
            "sensor.bad_item": "not-a-dict",
            "sensor.bad_off": {"offset": True},
            "sensor.nan_off": {"offset": float("nan")},
            "sensor.zero_no_date": {"offset": 0.0},
            "sensor.zero_verified": {"offset": -0.0, "calibrated_at": "2026-01-10"},
            "sensor.clamped": {"offset": 25.0, "calibrated_at": "invalid-date"},
            "Sensor.Dup": {"offset": 1.0, "calibrated_at": "2026-01-01"},
            "sensor.dup": {"offset": -2.5, "calibrated_at": "2026-05-01"},
        }
    )
    assert normalized == {
        "sensor.zero_verified": SensorCalibrationEntry(offset=0.0, calibrated_at="2026-01-10"),
        "sensor.clamped": SensorCalibrationEntry(offset=15.0, calibrated_at=None),
        "sensor.dup": SensorCalibrationEntry(offset=-2.5, calibrated_at="2026-05-01"),
    }

    assert resolve_sensor_calibration(None, "sensor.x", metric="temp") is None
    assert resolve_sensor_calibration({}, "   ", metric="temp") is None
    assert (
        resolve_sensor_calibration({"sensor.a": {"offset": 1.0}}, "sensor.b", metric="temp") is None
    )

    # Exact and case-insensitive matches clamp to the requested metric's offset bounds.
    raw_map = {"Sensor.Mixed": {"offset": 12.0, "calibrated_at": "2026-03-01"}}
    temp_cal = resolve_sensor_calibration(raw_map, "sensor.mixed", metric="temp")
    assert temp_cal == SensorCalibrationEntry(offset=5.0, calibrated_at="2026-03-01")
    rh_cal = resolve_sensor_calibration(raw_map, "Sensor.Mixed", metric="rh")
    assert rh_cal == SensorCalibrationEntry(offset=12.0, calibrated_at="2026-03-01")

    # Physically invalid/out-of-range raw readings MUST NOT be rehabilitated by offsets.
    assert apply_sensor_calibration(105.0, -10.0, metric="rh") == 105.0
    assert apply_sensor_calibration(0.5, 5.0, metric="rh") == 0.5
    assert apply_sensor_calibration(75.0, -5.0, metric="temp") == 75.0
    assert apply_sensor_calibration(-45.0, 5.0, metric="temp") == -45.0
    assert math.isnan(apply_sensor_calibration(float("nan"), 1.0, metric="temp"))
    assert math.isinf(apply_sensor_calibration(float("inf"), -1.0, metric="rh"))

    # Valid raw readings are adjusted and clamped within physical bounds.
    assert apply_sensor_calibration(24.0, -0.5, metric="temp") == 23.5
    assert apply_sensor_calibration(68.0, 5.0, metric="temp") == MAX_VALID_TEMP_C
    assert apply_sensor_calibration(-38.0, -5.0, metric="temp") == MIN_VALID_TEMP_C
    assert apply_sensor_calibration(98.0, 10.0, metric="rh") == MAX_VALID_RH_PCT
    assert apply_sensor_calibration(2.0, -10.0, metric="rh") == MIN_VALID_RH_PCT
    assert apply_sensor_calibration(20.0, float("nan"), metric="temp") == 20.0
    assert math.copysign(1.0, apply_sensor_calibration(-1.0, 1.0, metric="temp")) == 1.0


def test_calibration_age_reminder_and_salt_curves() -> None:
    """Verify 365-day reminder boundary and Greenspan (1977) NaCl / MgCl2 equilibrium curves."""
    today = date(2026, 6, 15)
    assert calibration_age_days(None, today=today) is None
    assert calibration_age_days("bad", today=today) is None
    assert calibration_age_days("2026-07-01", today=today) == 0
    assert calibration_age_days("2025-06-16", today=today) == 364
    assert calibration_age_days("2025-06-15", today=today) == SENSOR_CALIBRATION_REMINDER_DAYS

    assert is_calibration_due(None, today=today) is False
    assert is_calibration_due("2025-06-16", today=today) is False
    assert is_calibration_due("2025-06-15", today=today) is True
    assert is_calibration_due("2026-06-05", today=today, reminder_days=10) is True

    # Greenspan (1977) reference points across 0..50 C plus clamping and non-finite fallback.
    assert salt_equilibrium_rh_pct("nacl", 20.0) == pytest.approx(75.47, abs=0.02)
    assert salt_equilibrium_rh_pct("nacl", 25.0) == pytest.approx(75.29, abs=0.02)
    assert salt_equilibrium_rh_pct("nacl", 0.0) == pytest.approx(75.51, abs=0.02)
    assert salt_equilibrium_rh_pct("nacl", 50.0) == pytest.approx(74.43, abs=0.02)
    assert salt_equilibrium_rh_pct("nacl", -10.0) == salt_equilibrium_rh_pct("nacl", 0.0)
    assert salt_equilibrium_rh_pct("nacl", 80.0) == salt_equilibrium_rh_pct("nacl", 50.0)
    assert salt_equilibrium_rh_pct("nacl", float("nan")) == salt_equilibrium_rh_pct("nacl", 20.0)

    assert salt_equilibrium_rh_pct("mgcl2", 20.0) == pytest.approx(33.07, abs=0.02)
    assert salt_equilibrium_rh_pct("mgcl2", 25.0) == pytest.approx(32.78, abs=0.02)
    assert salt_equilibrium_rh_pct("mgcl2", 0.0) == pytest.approx(33.66, abs=0.02)
    assert salt_equilibrium_rh_pct("mgcl2", 50.0) == pytest.approx(30.54, abs=0.02)
    assert salt_equilibrium_rh_pct("mgcl2", -5.0) == salt_equilibrium_rh_pct("mgcl2", 0.0)
    assert salt_equilibrium_rh_pct("mgcl2", 75.0) == salt_equilibrium_rh_pct("mgcl2", 50.0)


def test_calibration_formatting_and_clean_id_helpers() -> None:
    """Verify signed offset formatting in EN/DE and clean sensor ID iteration."""
    assert format_calibration_offset_label(0.5, metric="temp", lang="en") == "+0.5 °C"
    assert format_calibration_offset_label(-0.5, metric="temp", lang="de") == "−0,5\u00a0°C"
    assert format_calibration_offset_label(0.0, metric="temp", lang="en") == "0.0 °C"
    assert format_calibration_offset_label(2.0, metric="rh", lang="en") == "+2%"
    assert format_calibration_offset_label(-2.5, metric="rh", lang="de") == "−2,5\u00a0%"
    assert format_calibration_offset_label(0.0, metric="rh", lang="en") == "0%"

    assert iter_clean_sensor_ids(" sensor.a ") == ("sensor.a",)
    assert iter_clean_sensor_ids("   ") == ()
    assert iter_clean_sensor_ids(None) == ()
    assert iter_clean_sensor_ids({"a": 1}) == ()
    assert iter_clean_sensor_ids(["sensor.a", "", "  ", 42, "sensor.b"]) == (
        "sensor.a",
        "sensor.b",
    )


def test_logbook_sensor_calibration_formatting() -> None:
    """Verify Logbook formatting for sensor calibration updates, clears, and fallbacks."""
    assert (
        format_activity_message(
            {
                "kind": "sensor_calibration",
                "reason_key": "sensor_calibration_updated",
                "detail": "Tent Temp: +0.5 °C (2026-06-15)",
            },
            language="en",
        )
        == "Sensor calibration updated: Tent Temp: +0.5 °C (2026-06-15)"
    )
    assert (
        format_activity_message(
            {
                "kind": "sensor_calibration",
                "reason_key": "sensor_calibration_cleared",
                "detail": "Zelt-Temperatur",
            },
            language="de",
        )
        == "Sensorkalibrierung zurückgesetzt: Zelt-Temperatur"
    )
    assert (
        format_activity_message(
            {
                "kind": "sensor_calibration",
                "reason_key": "sensor_calibration_updated",
                "target_entity_id": "sensor.tent_t",
                "to_state": "+0.5 °C",
            },
            language="en",
        )
        == "Sensor calibration updated: sensor.tent_t (+0.5 °C)"
    )
    assert (
        format_activity_message(
            {
                "kind": "sensor_calibration",
                "reason_key": "sensor_calibration_updated",
                "target_entity_id": "sensor.tent_t",
            },
            language="en",
        )
        == "Sensor calibration updated: sensor.tent_t"
    )


async def test_ws_calibration_lifecycle_shared_sync_activity_and_widgets(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """End-to-end WS calibration write, no-reload, shared-room sync, activity, and widgets."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")

    hass.states.async_set("sensor.cal_a_t", "24.0", {"friendly_name": "Tent A Temp"})
    hass.states.async_set("sensor.cal_a_h", "55.0", {"friendly_name": "Tent A RH"})
    hass.states.async_set("sensor.cal_a_ir", "22.5", {"friendly_name": "IR Leaf"})
    hass.states.async_set("sensor.cal_b_t", "23.0")
    hass.states.async_set("sensor.cal_b_h", "52.0")
    hass.states.async_set("sensor.cal_c_t", "21.0")
    hass.states.async_set("sensor.cal_c_h", "50.0")
    hass.states.async_set("sensor.shared_room_t", "20.0", {"friendly_name": "Shared Room Temp"})
    hass.states.async_set("sensor.shared_room_h", "48.0", {"friendly_name": "Shared Room RH"})
    hass.states.async_set("sensor.other_room_t", "19.0")
    hass.states.async_set("sensor.other_room_h", "45.0")
    hass.states.async_set("sensor.cal_jar_h", "61.0", {"friendly_name": "Jar 1 RH"})
    hass.states.async_set("sensor.cal_jar_t", "19.0", {"friendly_name": "Jar 1 Temp"})

    entry_a = await _setup_tent(
        hass,
        "Cal Tent A",
        temp_sensor="sensor.cal_a_t",
        humidity_sensor="sensor.cal_a_h",
    )
    entry_b = await _setup_tent(
        hass,
        "Cal Tent B",
        temp_sensor="sensor.cal_b_t",
        humidity_sensor="sensor.cal_b_h",
    )
    entry_c = await _setup_tent(
        hass,
        "Cal Tent C",
        temp_sensor="sensor.cal_c_t",
        humidity_sensor="sensor.cal_c_h",
    )

    hass.config_entries.async_update_entry(
        entry_a,
        options={**entry_a.options, CONF_IR_LEAF_TEMP_SENSOR: "sensor.cal_a_ir"},
    )
    # Attach shared Lung Room to A and B, plus a curing container on A, and a separate room on C.
    await _attach_lung_room(
        hass,
        entry_a,
        room_name="Basement",
        temp_sensors=["sensor.shared_room_t"],
        humidity_sensors=["sensor.shared_room_h"],
    )
    await _attach_lung_room(
        hass,
        entry_b,
        room_name="Basement",
        temp_sensors=["sensor.shared_room_t"],
        humidity_sensors=["sensor.shared_room_h"],
        share_with_entry=entry_a,
    )
    await _attach_lung_room(
        hass,
        entry_c,
        room_name="Attic",
        temp_sensors=["sensor.other_room_t"],
        humidity_sensors=["sensor.other_room_h"],
    )
    jar_flow = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": "user"},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar_flow["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar Alpha",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cal_jar_h",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.cal_jar_t",
        },
    )
    await hass.async_block_till_done()

    # Diagnostics contract and zero-calibration AI context stay completely unchanged.
    assert diagnostics.__all__ == [
        "TO_REDACT",
        "async_get_config_entry_diagnostics",
        "scrub_sensitive_text",
    ]
    ai_before = build_live_context_markdown(
        hass,
        entry_a.runtime_data.coordinator,
        selected_sections=[AI_SECTION_LIVE_CLIMATE],
    )
    assert "Sensor calibration offsets:" not in ai_before

    # Uncalibrated actuator & curing payloads omit optional calibration keys.
    act_before = await _call_ws(
        hass,
        {"id": 1, "type": WS_TYPE_ACTUATOR_OVERVIEW, "growbox": "Cal Tent A", "language": "en"},
    )
    assert act_before["success"] is True
    for s_row in act_before["result"]["sensors"]:
        assert "raw_value_label" not in s_row
        assert "calibration_offset_label" not in s_row
    cur_before = await _call_ws(
        hass,
        {"id": 2, "type": WS_TYPE_CURING_OVERVIEW, "growbox": "Cal Tent A", "language": "en"},
    )
    assert cur_before["success"] is True
    assert "rh_calibration_offset" not in cur_before["result"]["containers"][0]

    # Non-admin user is rejected cleanly.
    with pytest.raises(Unauthorized):
        await _call_ws(
            hass,
            {
                "id": 3,
                "type": WS_TYPE_SET_SENSOR_CALIBRATION,
                "entry_id": entry_a.entry_id,
                "entity_id": "sensor.cal_a_t",
                "offset": 0.5,
            },
            is_admin=False,
        )

    # Capture Activity Log events and verify NO config-entry reload happens on calibration edits.
    activity_events: list[Event[Any]] = []
    unsub_events = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, activity_events.append)
    orig_coord_a = entry_a.runtime_data.coordinator
    orig_coord_b = entry_b.runtime_data.coordinator

    try:
        # 1) Set tent temp offset (overdue date) & verify live telemetry + no reload.
        res_t = await _call_ws(
            hass,
            {
                "id": 10,
                "type": WS_TYPE_SET_SENSOR_CALIBRATION,
                "entry_id": entry_a.entry_id,
                "entity_id": "SENSOR.CAL_A_T",
                "offset": 0.5,
                "calibrated_at": "2025-01-01",
                "language": "en",
            },
        )
        assert res_t["success"] is True
        assert res_t["result"] == {
            "ok": True,
            "entry_id": entry_a.entry_id,
            "entity_id": "sensor.cal_a_t",
            "metric": "temp",
            "offset": 0.5,
            "calibrated_at": "2025-01-01",
            "synced_entries": 1,
        }
        assert entry_a.runtime_data.coordinator is orig_coord_a
        assert entry_a.state is ConfigEntryState.LOADED
        assert orig_coord_a.data is not None
        assert orig_coord_a.data.snapshot.growbox.temperature_c == pytest.approx(24.5)

        # 2) Set tent RH offset to verified 0.0 (default date = today) & verify preservation.
        res_h = await _call_ws(
            hass,
            {
                "id": 11,
                "type": WS_TYPE_SET_SENSOR_CALIBRATION,
                "growbox": "Cal Tent A",
                "entity_id": "sensor.cal_a_h",
                "offset": 0.0,
                "language": "en",
            },
        )
        assert res_h["success"] is True
        assert res_h["result"]["offset"] == 0.0
        assert res_h["result"]["calibrated_at"] == "2026-06-15"

        # 3) Set IR leaf offset and curing jar RH + temp offsets.
        res_ir = await _call_ws(
            hass,
            {
                "id": 12,
                "type": WS_TYPE_SET_SENSOR_CALIBRATION,
                "entry_id": entry_a.entry_id,
                "entity_id": "sensor.cal_a_ir",
                "offset": -0.8,
                "calibrated_at": "2026-06-01",
            },
        )
        assert res_ir["success"] is True
        assert orig_coord_a.data is not None
        assert orig_coord_a.data.snapshot.growbox.leaf_temperature_c == pytest.approx(21.7)

        res_jh = await _call_ws(
            hass,
            {
                "id": 13,
                "type": WS_TYPE_SET_SENSOR_CALIBRATION,
                "entry_id": entry_a.entry_id,
                "entity_id": "sensor.cal_jar_h",
                "offset": -2.0,
                "calibrated_at": "2026-06-01",
            },
        )
        assert res_jh["success"] is True
        res_jt = await _call_ws(
            hass,
            {
                "id": 14,
                "type": WS_TYPE_SET_SENSOR_CALIBRATION,
                "entry_id": entry_a.entry_id,
                "entity_id": "sensor.cal_jar_t",
                "offset": 0.6,
                "calibrated_at": "2026-06-01",
            },
        )
        assert res_jt["success"] is True
        assert orig_coord_a.data is not None
        assert orig_coord_a.data.snapshot.curing_containers[0].humidity_pct == pytest.approx(59.0)
        assert orig_coord_a.data.snapshot.curing_containers[0].temperature_c == pytest.approx(19.6)

        # 4) Set shared Lung-Room RH offset -> syncs to Tent B (not Tent C), zero reload.
        res_lr = await _call_ws(
            hass,
            {
                "id": 15,
                "type": WS_TYPE_SET_SENSOR_CALIBRATION,
                "entry_id": entry_a.entry_id,
                "entity_id": "sensor.shared_room_h",
                "offset": 3.0,
                "calibrated_at": "2026-06-10",
            },
        )
        assert res_lr["success"] is True
        assert res_lr["result"]["synced_entries"] == 2
        assert entry_b.runtime_data.coordinator is orig_coord_b
        assert orig_coord_a.data.snapshot.lung_room is not None
        assert orig_coord_a.data.snapshot.lung_room.relative_humidity_pct == pytest.approx(51.0)
        assert orig_coord_b.data is not None
        assert orig_coord_b.data.snapshot.lung_room is not None
        assert orig_coord_b.data.snapshot.lung_room.relative_humidity_pct == pytest.approx(51.0)
        assert CONF_SENSOR_CALIBRATIONS not in entry_c.options

        # Verify Settings Hub, Actuators, Curing, Field Guide, and AI Context payloads.
        cat = await _call_ws(
            hass,
            {
                "id": 20,
                "type": WS_TYPE_SETTINGS_CATALOG,
                "growbox": "Cal Tent A",
                "language": "en",
            },
        )
        assert cat["success"] is True
        gb_a = cat["result"]["growboxes"][0]
        cal_by_id = {c["entity_id"]: c for c in gb_a["sensor_calibrations"]}
        assert cal_by_id["sensor.cal_a_t"]["raw_value"] == 24.0
        assert cal_by_id["sensor.cal_a_t"]["calibrated_value"] == 24.5
        assert cal_by_id["sensor.cal_a_t"]["calibration_due"] is True
        assert cal_by_id["sensor.cal_a_h"]["offset"] == 0.0
        assert cal_by_id["sensor.cal_a_h"]["calibration_due"] is False
        assert cal_by_id["sensor.cal_a_ir"]["scope"] == "ir_leaf"
        assert cal_by_id["sensor.shared_room_h"]["scope"] == "lung_room"
        assert set(cal_by_id["sensor.shared_room_h"]["shared_tents"]) == {
            "Cal Tent A",
            "Cal Tent B",
        }
        assert cal_by_id["sensor.cal_jar_h"]["scope"] == "curing"

        act_after = await _call_ws(
            hass,
            {
                "id": 21,
                "type": WS_TYPE_ACTUATOR_OVERVIEW,
                "growbox": "Cal Tent A",
                "language": "en",
            },
        )
        s_by_id = {s["entity_id"]: s for s in act_after["result"]["sensors"]}
        assert s_by_id["sensor.cal_a_t"]["raw_value_label"] == "24.0 °C"
        assert s_by_id["sensor.cal_a_t"]["value_label"] == "24.5 °C"
        assert s_by_id["sensor.cal_a_t"]["calibration_offset_label"] == "+0.5 °C"
        assert s_by_id["sensor.cal_a_t"]["calibration_due"] is True
        assert s_by_id["sensor.cal_a_t"]["scope"] == "tent"
        assert s_by_id["sensor.cal_a_h"]["raw_value_label"] == "55%"
        assert s_by_id["sensor.cal_a_h"]["calibration_offset_label"] == "0%"

        cur_after = await _call_ws(
            hass,
            {"id": 22, "type": WS_TYPE_CURING_OVERVIEW, "growbox": "Cal Tent A", "language": "en"},
        )
        jar0 = cur_after["result"]["containers"][0]
        assert jar0["humidity_pct"] == 59.0
        assert jar0["rh_raw_pct"] == 61.0
        assert jar0["rh_calibration_offset"] == -2.0
        assert jar0["temperature_c"] == 19.6
        assert jar0["temp_raw_c"] == 19.0
        assert jar0["temp_calibration_offset"] == 0.6
        assert jar0["calibration_due"] is False

        fg_admin = await _call_ws(
            hass,
            {
                "id": 23,
                "type": WS_TYPE_FIELD_GUIDE_CONFIG,
                "growbox": "Cal Tent A",
                "language": "en",
            },
            is_admin=True,
        )
        assert fg_admin["result"]["is_admin"] is True
        assert any(
            s["entity_id"] == "sensor.cal_a_h"
            for s in fg_admin["result"]["tent_contexts"][0]["calibration_sensors"]
        )
        fg_viewer = await _call_ws(
            hass,
            {
                "id": 24,
                "type": WS_TYPE_FIELD_GUIDE_CONFIG,
                "growbox": "Cal Tent A",
                "language": "en",
            },
            is_admin=False,
        )
        assert fg_viewer["result"]["is_admin"] is False

        ai_after = build_live_context_markdown(
            hass,
            orig_coord_a,
            selected_sections=[AI_SECTION_LIVE_CLIMATE],
        )
        assert "Sensor calibration offsets:" in ai_after
        assert "Tent A Temp +0.5 °C (cal. 2025-01-01, recalibration due)" in ai_after
        assert "Shared Room RH +3.0% (cal. 2026-06-10)" in ai_after
        assert "Tent A RH" not in ai_after  # 0.0 offset and not overdue -> omitted

        # 5) Clear shared Lung-Room RH offset -> clears on BOTH Tent A and Tent B!
        res_clear_lr = await _call_ws(
            hass,
            {
                "id": 30,
                "type": WS_TYPE_SET_SENSOR_CALIBRATION,
                "entry_id": entry_a.entry_id,
                "entity_id": "sensor.shared_room_h",
                "clear": True,
            },
        )
        assert res_clear_lr["success"] is True
        assert res_clear_lr["result"]["offset"] is None
        assert res_clear_lr["result"]["calibrated_at"] is None
        assert res_clear_lr["result"]["synced_entries"] == 2
        assert CONF_SENSOR_CALIBRATIONS not in entry_b.options

        await hass.async_block_till_done()
        cal_events = [e for e in activity_events if e.data.get("kind") == "sensor_calibration"]
        assert len(cal_events) >= 2
        assert cal_events[0].data["reason_key"] == "sensor_calibration_updated"
        assert cal_events[0].data["manual"] is True
        assert cal_events[0].data["from_state"] == "none"
        assert cal_events[-1].data["reason_key"] == "sensor_calibration_cleared"
        assert cal_events[-1].data["to_state"] == "cleared"
    finally:
        unsub_events()


async def test_ws_calibration_validation_errors_and_unavailable_states(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify WS error codes and unavailable/stale sensor calibration rendering."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")

    # Empty growbox list still sets is_admin on field_guide_config.
    await async_setup_frontend(hass)
    fg_empty = await _call_ws(
        hass,
        {"id": 1, "type": WS_TYPE_FIELD_GUIDE_CONFIG, "language": "en"},
        is_admin=False,
    )
    assert fg_empty["result"]["is_admin"] is False

    hass.states.async_set("sensor.err_t", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.err_h", "55.0")
    entry = await _setup_tent(
        hass,
        "Err Tent",
        temp_sensor="sensor.err_t",
        humidity_sensor="sensor.err_h",
    )

    # Error cases via WS.
    for msg_id, payload, expected_code in (
        (
            10,
            {"entry_id": "nonexistent", "entity_id": "sensor.err_t", "offset": 0.5},
            "growbox_not_found",
        ),
        (
            11,
            {"entry_id": entry.entry_id, "entity_id": "   ", "offset": 0.5},
            "unknown_sensor",
        ),
        (
            12,
            {"entry_id": entry.entry_id, "entity_id": "sensor.unbound", "offset": 0.5},
            "unknown_sensor",
        ),
        (
            13,
            {"entry_id": entry.entry_id, "entity_id": "sensor.err_t"},
            "offset_required",
        ),
        (
            14,
            {"entry_id": entry.entry_id, "entity_id": "sensor.err_t", "offset": 9.0},
            "invalid_calibration_offset",
        ),
        (
            15,
            {"entry_id": entry.entry_id, "entity_id": "sensor.err_t", "offset": True},
            "invalid_calibration_offset",
        ),
        (
            16,
            {
                "entry_id": entry.entry_id,
                "entity_id": "sensor.err_t",
                "offset": 0.5,
                "calibrated_at": "2026-02-30",
            },
            "invalid_calibration_date",
        ),
    ):
        resp = await _call_ws(
            hass,
            {"id": msg_id, "type": WS_TYPE_SET_SENSOR_CALIBRATION, **payload},
        )
        assert resp["success"] is False
        assert resp["error"]["code"] == expected_code

    # Calibrating an unavailable sensor sets raw_value_label=None cleanly in actuator_overview.
    ok_resp = await _call_ws(
        hass,
        {
            "id": 20,
            "type": WS_TYPE_SET_SENSOR_CALIBRATION,
            "entry_id": entry.entry_id,
            "entity_id": "sensor.err_t",
            "offset": 1.0,
            "calibrated_at": "2026-06-01",
        },
    )
    assert ok_resp["success"] is True
    act = await _call_ws(
        hass,
        {"id": 21, "type": WS_TYPE_ACTUATOR_OVERVIEW, "growbox": "Err Tent", "language": "en"},
    )
    t_row = next(s for s in act["result"]["sensors"] if s["entity_id"] == "sensor.err_t")
    assert t_row["is_unavailable"] is True
    assert t_row["raw_value_label"] is None
    assert t_row["calibration_offset_label"] == "+1.0 °C"

    # Advance past staleness threshold to exercise stale branch in build_calibration_sensor_infos.
    freezer.move_to(
        datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
        + timedelta(seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 120)
    )
    infos = build_calibration_sensor_infos(
        hass,
        entry,
        now_utc=datetime(2026, 6, 15, 14, 0, tzinfo=UTC),
        lang="en",
    )
    rh_info = next(i for i in infos if i["entity_id"] == "sensor.err_h")
    assert rh_info["is_stale"] is True
    assert rh_info["is_unavailable"] is True

    # Direct action call while unloading fails closed with growbox_not_found.
    entry.runtime_data.coordinator._unloading = True
    try:
        with pytest.raises(SettingValidationError) as exc_info:
            await async_set_sensor_calibration_action(
                hass,
                entry_id=entry.entry_id,
                entity_id="sensor.err_t",
                offset=0.5,
            )
        assert exc_info.value.code == "growbox_not_found"
    finally:
        entry.runtime_data.coordinator._unloading = False


async def test_repairs_prunes_calibration_without_copying_and_options_preserves(
    hass: HomeAssistant,
) -> None:
    """Repairs never copies old offsets onto replacement sensors; OptionsFlow preserves/prunes."""
    # Unit test _mutate_entity_in_mapping: replacement AND removal both prune old sensor only.
    opts_replace: dict[str, object] = {
        CONF_SENSOR_CALIBRATIONS: {
            "Sensor.Old_T": {"offset": 1.2, "calibrated_at": "2026-01-01"},
            "sensor.keep_h": {"offset": -2.0, "calibrated_at": "2026-01-01"},
        }
    }
    assert _mutate_entity_in_mapping(opts_replace, "sensor.old_t", "sensor.new_t") is True
    assert opts_replace[CONF_SENSOR_CALIBRATIONS] == {
        "sensor.keep_h": {"offset": -2.0, "calibrated_at": "2026-01-01"}
    }
    assert _mutate_entity_in_mapping(opts_replace, "sensor.keep_h", None) is True
    assert CONF_SENSOR_CALIBRATIONS not in opts_replace

    # Shared Lung-Room Repair flow prunes replaced room sensor calibration on BOTH siblings.
    hass.states.async_set("sensor.rep_a_t", "24.0")
    hass.states.async_set("sensor.rep_a_h", "55.0")
    hass.states.async_set("sensor.rep_b_t", "23.0")
    hass.states.async_set("sensor.rep_b_h", "50.0")
    hass.states.async_set("sensor.rep_room_t_old", "20.0")
    hass.states.async_set("sensor.rep_room_t_new", "20.5")
    hass.states.async_set("sensor.rep_room_h", "48.0")
    hass.states.async_set("sensor.rep_ir_old", "22.0")
    hass.states.async_set("sensor.rep_ir_new", "22.2")

    entry_a = await _setup_tent(
        hass, "Rep Tent A", temp_sensor="sensor.rep_a_t", humidity_sensor="sensor.rep_a_h"
    )
    entry_b = await _setup_tent(
        hass, "Rep Tent B", temp_sensor="sensor.rep_b_t", humidity_sensor="sensor.rep_b_h"
    )
    await _attach_lung_room(
        hass,
        entry_a,
        room_name="Shared Repair Room",
        temp_sensors=["sensor.rep_room_t_old"],
        humidity_sensors=["sensor.rep_room_h"],
    )
    await _attach_lung_room(
        hass,
        entry_b,
        room_name="Shared Repair Room",
        temp_sensors=["sensor.rep_room_t_old"],
        humidity_sensors=["sensor.rep_room_h"],
        share_with_entry=entry_a,
    )
    hass.config_entries.async_update_entry(
        entry_a,
        options={
            **entry_a.options,
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.rep_ir_old",
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.rep_room_t_old": {"offset": 1.5, "calibrated_at": "2026-01-01"},
                "sensor.rep_ir_old": {"offset": -0.5, "calibrated_at": "2026-01-01"},
                "sensor.rep_a_t": {"offset": 0.3, "calibrated_at": "2026-01-01"},
            },
        },
    )
    hass.config_entries.async_update_entry(
        entry_b,
        options={
            **entry_b.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.rep_room_t_old": {"offset": 1.5, "calibrated_at": "2026-01-01"},
            },
        },
    )
    await hass.async_block_till_done()

    repair_flow = RebindMissingEntityRepairFlow(
        {"entry_id": entry_a.entry_id, "missing_entity_id": "sensor.rep_room_t_old"}
    )
    repair_flow.hass = hass
    res = await repair_flow.async_step_init({"replacement_entity": "sensor.rep_room_t_new"})
    assert res["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Old room sensor pruned from BOTH entries; replacement sensor does NOT inherit old offset.
    assert "sensor.rep_room_t_old" not in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.rep_room_t_new" not in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.rep_a_t" in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert CONF_SENSOR_CALIBRATIONS not in entry_b.options

    # OptionsFlow: saving tuning preserves calibrations; removing IR leaf prunes only IR leaf.
    opt_init = await hass.config_entries.options.async_init(entry_a.entry_id)
    opt_menu = await hass.config_entries.options.async_configure(
        opt_init["flow_id"], {"next_step_id": "auxiliary_sensors"}
    )
    opt_done = await hass.config_entries.options.async_configure(
        opt_menu["flow_id"],
        {CONF_IR_LEAF_TEMP_SENSOR: "sensor.rep_ir_new"},
    )
    assert opt_done["type"] is FlowResultType.CREATE_ENTRY
    assert "sensor.rep_ir_old" not in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.rep_a_t" in entry_a.options[CONF_SENSOR_CALIBRATIONS]

    # Removing the last calibration via IR leaf swap drops CONF_SENSOR_CALIBRATIONS cleanly.
    hass.config_entries.async_update_entry(
        entry_a,
        options={
            **entry_a.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.rep_ir_new": {"offset": 0.4, "calibrated_at": "2026-06-01"}
            },
        },
    )
    opt_init2 = await hass.config_entries.options.async_init(entry_a.entry_id)
    opt_menu2 = await hass.config_entries.options.async_configure(
        opt_init2["flow_id"], {"next_step_id": "auxiliary_sensors"}
    )
    opt_done2 = await hass.config_entries.options.async_configure(opt_menu2["flow_id"], {})
    assert opt_done2["type"] is FlowResultType.CREATE_ENTRY
    assert CONF_SENSOR_CALIBRATIONS not in entry_a.options


async def test_collect_bound_sensors_deduplication_and_fallback_labels(
    hass: HomeAssistant,
) -> None:
    """Verify deduplication when a sensor appears twice and localized fallback scope labels."""
    hass.states.async_set("sensor.dup_t", "24.0")
    hass.states.async_set("sensor.dup_h", "50.0")
    entry = await _setup_tent(
        hass, "Dup Tent", temp_sensor="sensor.dup_t", humidity_sensor="sensor.dup_h"
    )
    hass.config_entries.async_update_entry(
        entry,
        data={
            **entry.data,
            CONF_TEMP_SENSORS: ["sensor.dup_t", "SENSOR.DUP_T"],
            CONF_HUMIDITY_SENSORS: ["sensor.dup_h"],
        },
        options={
            **entry.options,
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.dup_t",
            CONF_SENSOR_PLACEMENTS: {},
        },
    )
    await hass.async_block_till_done()
    bound = collect_bound_calibration_sensors(hass, entry, lang="de")
    assert [b.entity_id for b in bound] == ["sensor.dup_t", "sensor.dup_h"]
    assert all(b.scope == "tent" and b.scope_label == "Zelt" for b in bound)


async def test_curing_overview_out_of_range_raw_rh_and_overdue_calibration(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify curing container calibration_due flag and out-of-range raw RH safety."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    hass.states.async_set("sensor.cur_t", "20.0")
    hass.states.async_set("sensor.cur_h", "55.0")
    hass.states.async_set("sensor.jar_oob_rh", "108.0")
    entry = await _setup_tent(
        hass, "Curing OOB Tent", temp_sensor="sensor.cur_t", humidity_sensor="sensor.cur_h"
    )
    jar_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": "user"},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar_flow["flow_id"]),
        {
            CONF_CONTAINER_NAME: "OOB Jar",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_oob_rh",
        },
    )
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.jar_oob_rh": {"offset": -10.0, "calibrated_at": "2024-01-01"},
            },
        },
    )
    await entry.runtime_data.coordinator.async_refresh()

    cur_resp = await _call_ws(
        hass,
        {"id": 1, "type": WS_TYPE_CURING_OVERVIEW, "growbox": "Curing OOB Tent", "language": "en"},
    )
    jar = cur_resp["result"]["containers"][0]
    assert jar["humidity_pct"] is None
    assert jar["rh_raw_pct"] is None
    assert jar["rh_calibration_offset"] == -10.0
    assert jar["calibration_due"] is True

    # ConfigSubentry import check (sanity).
    assert isinstance(next(iter(entry.subentries.values())), ConfigSubentry)
    assert DOMAIN == "kraut_control"
    assert isinstance(MappingProxyType({}), MappingProxyType)


async def test_calibration_edge_branches_sibling_mismatch_temp_only_jar_and_ai_variants(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover remaining branches across calibration_sensors, widgets/calibration, curing, repairs, and AI."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")

    # Repairs returns False when sensor_calibrations exists without old_entity_id.
    opts_no_match: dict[str, object] = {
        CONF_SENSOR_CALIBRATIONS: {"sensor.other": {"offset": 0.5, "calibrated_at": "2026-01-01"}}
    }
    assert _mutate_entity_in_mapping(opts_no_match, "sensor.missing", "sensor.new") is False

    # live_entry_coordinator returns None when entry has no live runtime_data.
    unloaded = type("FakeEntry", (), {"runtime_data": None})()
    assert live_entry_coordinator(cast(Any, unloaded)) is None

    hass.states.async_set("sensor.edge_a_t", "24.0")
    hass.states.async_set("sensor.edge_a_h", "55.0")
    hass.states.async_set("sensor.edge_b_t", "23.0")
    hass.states.async_set("sensor.edge_b_h", "52.0")
    hass.states.async_set("sensor.edge_lr_t_a", "20.0")
    hass.states.async_set("sensor.edge_lr_h_a", "48.0")
    hass.states.async_set("sensor.edge_lr_t_b", "20.5")
    hass.states.async_set("sensor.edge_lr_h_b", "49.0")
    hass.states.async_set("sensor.edge_jar_t", "19.0")
    hass.states.async_set("sensor.edge_jar_h", "60.0")

    entry_a = await _setup_tent(
        hass, "Edge Tent A", temp_sensor="sensor.edge_a_t", humidity_sensor="sensor.edge_a_h"
    )
    entry_b = await _setup_tent(
        hass, "Edge Tent B", temp_sensor="sensor.edge_b_t", humidity_sensor="sensor.edge_b_h"
    )
    await _attach_lung_room(
        hass,
        entry_a,
        room_name="Edge Room",
        temp_sensors=["sensor.edge_lr_t_a"],
        humidity_sensors=["sensor.edge_lr_h_a"],
    )
    await _attach_lung_room(
        hass,
        entry_b,
        room_name="Edge Room",
        temp_sensors=["sensor.edge_lr_t_a"],
        humidity_sensors=["sensor.edge_lr_h_a"],
        share_with_entry=entry_a,
    )
    # Diverge sibling B's lung room sensors so _subentry_binds_sensor returns False for A's sensor.
    sub_b = next(
        s for s in entry_b.subentries.values() if s.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
    )
    hass.config_entries.async_update_subentry(
        entry_b,
        sub_b,
        data={
            **sub_b.data,
            CONF_ROOM_TEMP_SENSORS: ["sensor.edge_lr_t_b"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.edge_lr_h_b"],
        },
    )
    await hass.async_block_till_done()

    # Setting calibration on A's room sensor skips B because B does not bind sensor.edge_lr_t_a.
    res = await async_set_sensor_calibration_action(
        hass,
        entry_id=entry_a.entry_id,
        entity_id="sensor.edge_lr_t_a",
        offset=0.5,
        calibrated_at="2026-06-15",
    )
    assert res["synced_entries"] == 1
    assert CONF_SENSOR_CALIBRATIONS not in entry_b.options

    # Curing jar with ONLY temp calibration (no RH calibration) + jar without RH sensor.
    jar_flow = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": "user"},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar_flow["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Temp Cal Jar",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.edge_jar_h",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.edge_jar_t",
        },
    )
    hass.config_entries.async_update_entry(
        entry_a,
        options={
            **entry_a.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.edge_jar_t": {"offset": 0.5, "calibrated_at": "2026-06-01"},
            },
        },
    )
    await entry_a.runtime_data.coordinator.async_refresh()
    cur_resp = await _call_ws(
        hass,
        {"id": 1, "type": WS_TYPE_CURING_OVERVIEW, "growbox": "Edge Tent A", "language": "en"},
    )
    jar_payload = cur_resp["result"]["containers"][0]
    assert "rh_calibration_offset" not in jar_payload
    assert jar_payload["temp_calibration_offset"] == 0.5
    assert jar_payload["temp_raw_c"] == 19.0

    # AI context: zero-offset non-due only -> no line; offset without date -> no "(cal. ...)" suffix;
    # plus entry with no lung room, no IR leaf, and duplicate sensor ID.
    hass.config_entries.async_update_entry(
        entry_b,
        data={
            **entry_b.data,
            CONF_TEMP_SENSORS: ["sensor.edge_b_t", "SENSOR.EDGE_B_T"],
        },
        options={
            **entry_b.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.edge_b_t": {"offset": 0.0, "calibrated_at": "2026-06-15"},
            },
        },
    )
    # Remove lung room from B to exercise no-lung-room branch in AI context & collector.
    hass.config_entries.async_remove_subentry(entry_b, sub_b.subentry_id)
    await hass.async_block_till_done()

    ai_zero = build_live_context_markdown(
        hass,
        entry_b.runtime_data.coordinator,
        selected_sections=[AI_SECTION_LIVE_CLIMATE],
    )
    assert "Sensor calibration offsets:" not in ai_zero

    hass.config_entries.async_update_entry(
        entry_b,
        options={
            **entry_b.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.edge_b_t": {"offset": -0.4},
            },
        },
    )
    ai_no_date = build_live_context_markdown(
        hass,
        entry_b.runtime_data.coordinator,
        selected_sections=[AI_SECTION_LIVE_CLIMATE],
    )
    assert "Sensor calibration offsets:" in ai_no_date
    assert "-0.4 °C" in ai_no_date
    assert "cal." not in ai_no_date

    # Unloaded entry in collect_bound_calibration_sensors skips coordinator-only subentries cleanly.
    fake_unloaded = type(
        "UnloadedEntry",
        (),
        {
            "entry_id": "unloaded_1",
            "data": {CONF_TEMP_SENSORS: ["sensor.edge_b_t"], CONF_HUMIDITY_SENSORS: []},
            "options": {},
            "runtime_data": None,
        },
    )()
    assert [
        s.entity_id
        for s in collect_bound_calibration_sensors(hass, cast(Any, fake_unloaded), lang="en")
    ] == ["sensor.edge_b_t"]

    # Curing subentry with empty RH sensor (edge case) is skipped cleanly by collector.
    jar_sub = next(
        s for s in entry_a.subentries.values() if s.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
    )
    hass.config_entries.async_update_subentry(
        entry_a,
        jar_sub,
        data={CONF_CONTAINER_NAME: "No RH Jar", CONF_CONTAINER_HUMIDITY_SENSOR: ""},
    )
    await hass.async_block_till_done()
    assert not any(
        s.scope == "curing" for s in collect_bound_calibration_sensors(hass, entry_a, lang="en")
    )


def test_collect_calibratable_sensor_ids_and_prune_sensor_calibrations() -> None:
    """Verify pure calibratable sensor collection and orphaned calibration pruning."""
    active = collect_calibratable_sensor_ids(
        {
            CONF_TEMP_SENSORS: [" Sensor.T1 ", ""],
            CONF_HUMIDITY_SENSORS: "sensor.h1",
        },
        {CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir1"},
        [
            (
                SUBENTRY_TYPE_LUNG_ROOM,
                {
                    CONF_ROOM_TEMP_SENSORS: ["sensor.rt1"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh1"],
                },
            ),
            (
                SUBENTRY_TYPE_CURING_CONTAINER,
                {
                    CONF_CONTAINER_TEMP_SENSOR: "sensor.jt1",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jh1",
                },
            ),
            ("irrigation_zone", {"soil_moisture_sensor": "sensor.vwc1"}),
        ],
    )
    assert active == frozenset(
        {
            "sensor.t1",
            "sensor.h1",
            "sensor.ir1",
            "sensor.rt1",
            "sensor.rh1",
            "sensor.jt1",
            "sensor.jh1",
        }
    )

    # Non-iterable / mapping and blank string sensor values are ignored safely.
    assert (
        collect_calibratable_sensor_ids(
            {CONF_TEMP_SENSORS: {"bad": 1}, CONF_HUMIDITY_SENSORS: "   "},
            {},
            [],
        )
        == frozenset()
    )

    # No calibrations or all still active -> returns None (no-op).
    assert prune_sensor_calibrations({}, active) is None
    assert prune_sensor_calibrations({CONF_SENSOR_CALIBRATIONS: {}}, active) is None
    opts_all_active: dict[str, object] = {
        CONF_SENSOR_CALIBRATIONS: {
            "SENSOR.T1": {"offset": 0.5, "calibrated_at": "2026-06-01"},
        }
    }
    assert prune_sensor_calibrations(opts_all_active, active) is None

    # Partial prune retains bound sensors and removes orphaned/malformed keys.
    opts_partial: dict[str, object] = {
        CONF_SENSOR_CALIBRATIONS: {
            "sensor.t1": {"offset": 0.5, "calibrated_at": "2026-06-01"},
            "sensor.removed": {"offset": -1.0, "calibrated_at": "2026-06-01"},
        },
        "keep_other": True,
    }
    pruned = prune_sensor_calibrations(opts_partial, active)
    assert pruned == {
        CONF_SENSOR_CALIBRATIONS: {
            "sensor.t1": {"offset": 0.5, "calibrated_at": "2026-06-01"},
        },
        "keep_other": True,
    }

    # Pruning the last entry pops CONF_SENSOR_CALIBRATIONS completely.
    pruned_empty = prune_sensor_calibrations(
        {CONF_SENSOR_CALIBRATIONS: {"sensor.removed": {"offset": 1.0}}, "keep_other": True},
        active,
    )
    assert pruned_empty == {"keep_other": True}


async def test_shared_lung_room_adoption_copies_calibrations_and_unloaded_sibling_sync(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """1-click Lung Room adoption copies room calibrations and sync reaches unloaded siblings."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")

    for eid, val in (
        ("sensor.adopt_a_t", "24.0"),
        ("sensor.adopt_a_h", "55.0"),
        ("sensor.adopt_b_t", "23.0"),
        ("sensor.adopt_b_h", "52.0"),
        ("sensor.adopt_room_t", "20.0"),
        ("sensor.adopt_room_h", "48.0"),
    ):
        hass.states.async_set(eid, val)

    entry_a = await _setup_tent(
        hass,
        "Adopt Tent A",
        temp_sensor="sensor.adopt_a_t",
        humidity_sensor="sensor.adopt_a_h",
    )
    entry_b = await _setup_tent(
        hass,
        "Adopt Tent B",
        temp_sensor="sensor.adopt_b_t",
        humidity_sensor="sensor.adopt_b_h",
        options={
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.adopt_b_t": {"offset": -0.3, "calibrated_at": "2026-05-01"},
            }
        },
    )
    await _attach_lung_room(
        hass,
        entry_a,
        room_name="Adopt Cellar",
        temp_sensors=["sensor.adopt_room_t"],
        humidity_sensors=["sensor.adopt_room_h"],
    )
    # Calibrate both Tent A's own sensor and the Lung Room's sensors (including undated offset).
    hass.config_entries.async_update_entry(
        entry_a,
        options={
            **entry_a.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.adopt_a_t": {"offset": 0.9, "calibrated_at": "2026-06-01"},
                "sensor.adopt_room_t": {"offset": 0.7, "calibrated_at": "2026-06-02"},
                "sensor.adopt_room_h": {"offset": -2.5},
            },
        },
    )
    await hass.async_block_till_done()

    # 1) 1-click adoption on Tent B copies room calibrations (not Tent A's tent probe) and keeps B's probe.
    await _attach_lung_room(
        hass,
        entry_b,
        room_name="Adopt Cellar",
        temp_sensors=["sensor.adopt_room_t"],
        humidity_sensors=["sensor.adopt_room_h"],
        share_with_entry=entry_a,
    )
    assert entry_b.options[CONF_SENSOR_CALIBRATIONS] == {
        "sensor.adopt_b_t": {"offset": -0.3, "calibrated_at": "2026-05-01"},
        "sensor.adopt_room_t": {"offset": 0.7, "calibrated_at": "2026-06-02"},
        "sensor.adopt_room_h": {"offset": -2.5},
    }

    # 2) Unload Tent B; updating and clearing a room calibration on Tent A still syncs to unloaded Tent B!
    assert await hass.config_entries.async_unload(entry_b.entry_id)
    await hass.async_block_till_done()
    assert entry_b.state is ConfigEntryState.NOT_LOADED

    res_set = await async_set_sensor_calibration_action(
        hass,
        entry_id=entry_a.entry_id,
        entity_id="sensor.adopt_room_t",
        offset=-0.4,
        calibrated_at="2026-06-15",
    )
    assert res_set["synced_entries"] == 2
    assert entry_b.options[CONF_SENSOR_CALIBRATIONS]["sensor.adopt_room_t"] == {
        "offset": -0.4,
        "calibrated_at": "2026-06-15",
    }

    res_clear = await async_set_sensor_calibration_action(
        hass,
        entry_id=entry_a.entry_id,
        entity_id="sensor.adopt_room_t",
        clear=True,
    )
    assert res_clear["synced_entries"] == 2
    assert "sensor.adopt_room_t" not in entry_b.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.adopt_b_t" in entry_b.options[CONF_SENSOR_CALIBRATIONS]


async def test_reconfigure_prunes_orphaned_sensor_calibrations_across_flows(
    hass: HomeAssistant,
) -> None:
    """ConfigFlow, LungRoom, and CuringContainer reconfigures prune removed sensor calibrations."""
    for eid, val in (
        ("sensor.pr_a_t1", "24.0"),
        ("sensor.pr_a_t2", "24.5"),
        ("sensor.pr_a_h1", "55.0"),
        ("sensor.pr_b_t1", "23.0"),
        ("sensor.pr_b_h1", "52.0"),
        ("sensor.pr_lr_t1", "20.0"),
        ("sensor.pr_lr_t2", "20.5"),
        ("sensor.pr_lr_h1", "48.0"),
        ("sensor.pr_jar_t1", "19.0"),
        ("sensor.pr_jar_h1", "61.0"),
        ("sensor.pr_jar_h2", "60.0"),
    ):
        hass.states.async_set(eid, val)

    entry_a = await _setup_tent(
        hass,
        "Prune Tent A",
        temp_sensor="sensor.pr_a_t1",
        humidity_sensor="sensor.pr_a_h1",
    )
    entry_b = await _setup_tent(
        hass,
        "Prune Tent B",
        temp_sensor="sensor.pr_b_t1",
        humidity_sensor="sensor.pr_b_h1",
    )
    await _attach_lung_room(
        hass,
        entry_a,
        room_name="Prune Cellar",
        temp_sensors=["sensor.pr_lr_t1"],
        humidity_sensors=["sensor.pr_lr_h1"],
    )
    await _attach_lung_room(
        hass,
        entry_b,
        room_name="Prune Cellar",
        temp_sensors=["sensor.pr_lr_t1"],
        humidity_sensors=["sensor.pr_lr_h1"],
        share_with_entry=entry_a,
    )
    jar_init = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": "user"},
    )
    jar_created = await hass.config_entries.subentries.async_configure(
        str(jar_init["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Prune Jar",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.pr_jar_h1",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.pr_jar_t1",
        },
    )
    assert jar_created["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    hass.config_entries.async_update_entry(
        entry_a,
        options={
            **entry_a.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.pr_a_t1": {"offset": 0.5, "calibrated_at": "2026-06-01"},
                "sensor.pr_a_h1": {"offset": -1.0, "calibrated_at": "2026-06-01"},
                "sensor.pr_lr_t1": {"offset": 0.8, "calibrated_at": "2026-06-01"},
                "sensor.pr_jar_h1": {"offset": -2.0, "calibrated_at": "2026-06-01"},
                "sensor.pr_jar_t1": {"offset": 0.4, "calibrated_at": "2026-06-01"},
            },
        },
    )
    hass.config_entries.async_update_entry(
        entry_b,
        options={
            **entry_b.options,
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.pr_b_t1": {"offset": 0.2, "calibrated_at": "2026-06-01"},
                "sensor.pr_lr_t1": {"offset": 0.8, "calibrated_at": "2026-06-01"},
            },
        },
    )
    await hass.async_block_till_done()

    # 1) ConfigFlow reconfigure swaps tent temp sensor pr_a_t1 -> pr_a_t2: prunes pr_a_t1 only.
    cf_init = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": "reconfigure", "entry_id": entry_a.entry_id},
    )
    cf_s2 = await hass.config_entries.flow.async_configure(
        cf_init["flow_id"],
        {
            "name": "Prune Tent A",
            CONF_TEMP_SENSORS: ["sensor.pr_a_t2"],
            CONF_HUMIDITY_SENSORS: ["sensor.pr_a_h1"],
        },
    )
    cf_s3 = await hass.config_entries.flow.async_configure(cf_s2["flow_id"], {})
    cf_done = await hass.config_entries.flow.async_configure(cf_s3["flow_id"], {})
    assert cf_done["type"] is FlowResultType.ABORT
    assert cf_done["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()

    assert "sensor.pr_a_t1" not in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.pr_a_h1" in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.pr_lr_t1" in entry_a.options[CONF_SENSOR_CALIBRATIONS]

    # 2) LungRoom subentry reconfigure swaps pr_lr_t1 -> pr_lr_t2: prunes on BOTH Tent A and Tent B!
    lr_sub_a = next(
        s for s in entry_a.subentries.values() if s.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
    )
    lr_rec = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": "reconfigure", "subentry_id": lr_sub_a.subentry_id},
    )
    lr_done = await hass.config_entries.subentries.async_configure(
        str(lr_rec["flow_id"]),
        {
            CONF_ROOM_NAME: "Prune Cellar",
            CONF_ROOM_TEMP_SENSORS: ["sensor.pr_lr_t2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.pr_lr_h1"],
        },
    )
    assert lr_done["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()

    assert "sensor.pr_lr_t1" not in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.pr_lr_t1" not in entry_b.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.pr_b_t1" in entry_b.options[CONF_SENSOR_CALIBRATIONS]

    # 3) CuringContainer subentry reconfigure swaps jar RH and drops optional jar temp: prunes both!
    jar_sub_a = next(
        s for s in entry_a.subentries.values() if s.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
    )
    jar_rec = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": "reconfigure", "subentry_id": jar_sub_a.subentry_id},
    )
    jar_done = await hass.config_entries.subentries.async_configure(
        str(jar_rec["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Prune Jar",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.pr_jar_h2",
        },
    )
    assert jar_done["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()

    assert "sensor.pr_jar_h1" not in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.pr_jar_t1" not in entry_a.options[CONF_SENSOR_CALIBRATIONS]
    assert "sensor.pr_a_h1" in entry_a.options[CONF_SENSOR_CALIBRATIONS]


async def test_calibration_sensor_infos_surface_plausibility_faults_only_when_implausible(
    hass: HomeAssistant,
) -> None:
    """Calibration UI metadata flags implausible sensors case-insensitively and omits when healthy."""
    from dataclasses import replace

    from custom_components.kraut_control.engine.models import SensorPlausibilityFault, ZoneKind

    hass.states.async_set("sensor.cal_plaus_t", "24.0")
    hass.states.async_set("sensor.cal_plaus_h", "99.9")
    entry = await _setup_tent(
        hass,
        "Plaus Cal Tent",
        temp_sensor="sensor.cal_plaus_t",
        humidity_sensor="sensor.cal_plaus_h",
    )
    coord = entry.runtime_data.coordinator
    now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)

    # Healthy sensors omit plausibility fields entirely.
    healthy_infos = build_calibration_sensor_infos(hass, entry, now_utc=now, lang="en")
    for item in healthy_infos:
        assert "is_implausible" not in item
        assert "plausibility_reason_label" not in item

    # Seed case-mismatched plausibility fault on the RH probe only.
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        sensor_plausibility_faults=(
            SensorPlausibilityFault(
                sensor_id="SENSOR.CAL_PLAUS_H",
                metric="rh",
                kind="saturated_rh",
                zone=ZoneKind.GROWBOX,
                raw_value=99.9,
            ),
        ),
    )
    en_by_id = {
        item["entity_id"]: item
        for item in build_calibration_sensor_infos(hass, entry, now_utc=now, lang="en")
    }
    assert "is_implausible" not in en_by_id["sensor.cal_plaus_t"]
    assert en_by_id["sensor.cal_plaus_h"].get("is_implausible") is True
    assert (
        "saturated" in en_by_id["sensor.cal_plaus_h"].get("plausibility_reason_label", "").lower()
    )

    de_by_id = {
        item["entity_id"]: item
        for item in build_calibration_sensor_infos(hass, entry, now_utc=now, lang="de")
    }
    assert de_by_id["sensor.cal_plaus_h"].get("is_implausible") is True
    assert "gesättigt" in de_by_id["sensor.cal_plaus_h"].get("plausibility_reason_label", "")
