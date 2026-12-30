"""Unit and integration tests for KrautControl climate service schemas and handlers."""

from __future__ import annotations

from datetime import datetime, time, timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import probatio as vol
import pytest
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DOMAIN,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
    SERVICE_SET_ACTUATOR_EXCLUSION,
    SERVICE_SHIFT_LIGHTS_ON_TIME,
)
from custom_components.kraut_control.services import climate as climate_services
from custom_components.kraut_control.services.climate import (
    SET_ACTUATOR_EXCLUSION_SCHEMA,
    SHIFT_LIGHTS_ON_TIME_SCHEMA,
    _handle_set_actuator_exclusion,
    _handle_shift_lights_on_time,
)
from custom_components.kraut_control.services.const import (
    ATTR_ACTUATOR_ENTITY_ID,
    ATTR_CANCEL,
    ATTR_DURATION_MINUTES,
    ATTR_EXCLUDED,
    ATTR_EXTEND,
    ATTR_MAX_MINUTES_PER_DAY,
    ATTR_TARGET_TIME,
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
    exhaust_fan: str | None = None,
    lights_on_time: str = "06:00:00",
) -> MockConfigEntry:
    temp_eid = f"sensor.clim_svc_t_{suffix}"
    hum_eid = f"sensor.clim_svc_h_{suffix}"
    hass.states.async_set(temp_eid, "24.0")
    hass.states.async_set(hum_eid, "55.0")
    if exhaust_fan is not None:
        hass.states.async_set(exhaust_fan, "on", {"percentage": 40})
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"clim_svc_{suffix}",
        name=name,
        temp_sensors=(temp_eid,),
        humidity_sensors=(hum_eid,),
        exhaust_fan=exhaust_fan,
        lights_on_time=lights_on_time,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_module_exports_and_set_actuator_exclusion_schema() -> None:
    """SET_ACTUATOR_EXCLUSION_SCHEMA enforces entity IDs, booleans, and duration bounds."""
    assert set(climate_services.__all__) == {
        "ACKNOWLEDGE_FIRE_SHUTDOWN_SCHEMA",
        "SET_ACTUATOR_EXCLUSION_SCHEMA",
        "SHIFT_LIGHTS_ON_TIME_SCHEMA",
        "_handle_acknowledge_fire_shutdown",
        "_handle_set_actuator_exclusion",
        "_handle_shift_lights_on_time",
    }

    parsed_default = SET_ACTUATOR_EXCLUSION_SCHEMA(
        {
            "entity_id": "all",
            ATTR_ACTUATOR_ENTITY_ID: "FAN.EXHAUST_MAIN",
        }
    )
    assert parsed_default[ATTR_ACTUATOR_ENTITY_ID] == "fan.exhaust_main"
    assert parsed_default[ATTR_EXCLUDED] is True
    assert parsed_default[ATTR_EXTEND] is False
    assert ATTR_DURATION_MINUTES not in parsed_default

    for raw_dur, expected_dur in (
        (1, 1.0),
        (1.0, 1.0),
        ("1.5", 1.5),
        (43200, 43200.0),
        ("43200", 43200.0),
    ):
        parsed = SET_ACTUATOR_EXCLUSION_SCHEMA(
            {
                "entity_id": "all",
                ATTR_ACTUATOR_ENTITY_ID: "fan.exhaust",
                ATTR_EXCLUDED: "false",
                ATTR_DURATION_MINUTES: raw_dur,
                ATTR_EXTEND: "yes",
            }
        )
        assert parsed[ATTR_EXCLUDED] is False
        assert parsed[ATTR_EXTEND] is True
        assert parsed[ATTR_DURATION_MINUTES] == expected_dur
        assert type(parsed[ATTR_DURATION_MINUTES]) is float

    for bad_actuator in ("", "   ", "not_an_entity", "  fan.exhaust  ", None, 123):
        with pytest.raises(vol.Invalid):
            SET_ACTUATOR_EXCLUSION_SCHEMA(
                {"entity_id": "all", ATTR_ACTUATOR_ENTITY_ID: bad_actuator}
            )

    with pytest.raises(vol.Invalid):
        SET_ACTUATOR_EXCLUSION_SCHEMA({"entity_id": "all"})

    for bad_dur in (
        0,
        0.99,
        -5.0,
        -0.0,
        43200.01,
        50000,
        True,
        False,
        float("nan"),
        float("inf"),
        "-inf",
        10**400,
        "bad",
        None,
    ):
        with pytest.raises(vol.Invalid):
            SET_ACTUATOR_EXCLUSION_SCHEMA(
                {
                    "entity_id": "all",
                    ATTR_ACTUATOR_ENTITY_ID: "fan.exhaust",
                    ATTR_DURATION_MINUTES: bad_dur,
                }
            )

    bad_bools: tuple[object, ...] = ("maybe", None, [])
    for flag in (ATTR_EXCLUDED, ATTR_EXTEND):
        for bad_bool in bad_bools:
            with pytest.raises(vol.Invalid):
                SET_ACTUATOR_EXCLUSION_SCHEMA(
                    {
                        "entity_id": "all",
                        ATTR_ACTUATOR_ENTITY_ID: "fan.exhaust",
                        flag: bad_bool,
                    }
                )


def test_shift_lights_on_time_schema_validation() -> None:
    """SHIFT_LIGHTS_ON_TIME_SCHEMA validates time parsing, step caps, and cancel flags."""
    parsed_default = SHIFT_LIGHTS_ON_TIME_SCHEMA({"entity_id": "all"})
    assert parsed_default[ATTR_MAX_MINUTES_PER_DAY] == DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES
    assert parsed_default[ATTR_CANCEL] is False
    assert ATTR_TARGET_TIME not in parsed_default

    for raw_time, expected_time in (
        ("08:00", time(8, 0)),
        ("08:00:30", time(8, 0, 30)),
        (" 09:15 ", time(9, 15)),
        (time(7, 30), time(7, 30)),
    ):
        parsed = SHIFT_LIGHTS_ON_TIME_SCHEMA(
            {
                "entity_id": "all",
                ATTR_TARGET_TIME: raw_time,
                ATTR_MAX_MINUTES_PER_DAY: MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
                ATTR_CANCEL: "false",
            }
        )
        assert parsed[ATTR_TARGET_TIME] == expected_time
        assert parsed[ATTR_MAX_MINUTES_PER_DAY] == MIN_LIGHTS_ON_SHIFT_STEP_MINUTES
        assert parsed[ATTR_CANCEL] is False

    for raw_step, expected_step in (
        (MIN_LIGHTS_ON_SHIFT_STEP_MINUTES, MIN_LIGHTS_ON_SHIFT_STEP_MINUTES),
        (MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, MAX_LIGHTS_ON_SHIFT_STEP_MINUTES),
        (30.0, 30),
        ("45", 45),
    ):
        parsed_step = SHIFT_LIGHTS_ON_TIME_SCHEMA(
            {"entity_id": "all", ATTR_MAX_MINUTES_PER_DAY: raw_step}
        )
        assert parsed_step[ATTR_MAX_MINUTES_PER_DAY] == expected_step
        assert type(parsed_step[ATTR_MAX_MINUTES_PER_DAY]) is int

    for bad_time in ("25:00", "bad", "", None, 123, True, datetime(2026, 1, 1, 8, 0)):
        with pytest.raises(vol.Invalid):
            SHIFT_LIGHTS_ON_TIME_SCHEMA({"entity_id": "all", ATTR_TARGET_TIME: bad_time})

    for bad_step in (
        MIN_LIGHTS_ON_SHIFT_STEP_MINUTES - 1,
        0,
        -10,
        MAX_LIGHTS_ON_SHIFT_STEP_MINUTES + 1,
        30.5,
        True,
        False,
        float("nan"),
        float("inf"),
        "bad",
        None,
    ):
        with pytest.raises(vol.Invalid):
            SHIFT_LIGHTS_ON_TIME_SCHEMA({"entity_id": "all", ATTR_MAX_MINUTES_PER_DAY: bad_step})

    bad_cancels: tuple[object, ...] = ("maybe", None, [])
    for bad_cancel in bad_cancels:
        with pytest.raises(vol.Invalid):
            SHIFT_LIGHTS_ON_TIME_SCHEMA({"entity_id": "all", ATTR_CANCEL: bad_cancel})


async def test_handle_set_actuator_exclusion_service_and_direct_validation(
    hass: HomeAssistant,
) -> None:
    """Exclusion service and direct handler enforce strict parsing, blanks, and bounds."""
    exhaust_eid = "fan.clim_svc_exh"
    entry = await _setup_growbox(
        hass,
        entry_id="01KRAUT_CLIM_EX1",
        name="Climate Tent",
        suffix="ex1",
        exhaust_fan=exhaust_eid,
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    # Service call: indefinite exclusion with schema defaults.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {"entity_id": status_eid, ATTR_ACTUATOR_ENTITY_ID: exhaust_eid},
        blocking=True,
    )
    assert exhaust_eid in coord.stored_state.excluded_actuators
    assert coord.stored_state.excluded_actuators[exhaust_eid] is None

    # Service call: timed exclusion + extend.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {
            "entity_id": status_eid,
            ATTR_ACTUATOR_ENTITY_ID: exhaust_eid,
            ATTR_EXCLUDED: True,
            ATTR_DURATION_MINUTES: 30,
        },
        blocking=True,
    )
    first_until = coord.stored_state.excluded_actuators[exhaust_eid]
    assert first_until is not None

    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        {
            "entity_id": status_eid,
            ATTR_ACTUATOR_ENTITY_ID: exhaust_eid,
            ATTR_EXCLUDED: True,
            ATTR_DURATION_MINUTES: 45,
            ATTR_EXTEND: True,
        },
        blocking=True,
    )
    extended_until = coord.stored_state.excluded_actuators[exhaust_eid]
    assert extended_until is not None
    assert extended_until >= first_until + timedelta(minutes=44)

    # Direct handler call: string "false" must resume (never treated as truthy bool("false")).
    await _handle_set_actuator_exclusion(
        hass,
        _call(
            hass,
            SERVICE_SET_ACTUATOR_EXCLUSION,
            {
                "entity_id": status_eid,
                ATTR_ACTUATOR_ENTITY_ID: f"  {exhaust_eid.upper()}  ",
                ATTR_EXCLUDED: "false",
                ATTR_EXTEND: "false",
            },
        ),
    )
    assert exhaust_eid not in coord.stored_state.excluded_actuators

    # Direct handler call: omitted / None optional flags default to excluded=True, extend=False.
    await _handle_set_actuator_exclusion(
        hass,
        _call(
            hass,
            SERVICE_SET_ACTUATOR_EXCLUSION,
            {
                "entity_id": status_eid,
                ATTR_ACTUATOR_ENTITY_ID: f"  {exhaust_eid}  ",
                ATTR_EXCLUDED: None,
                ATTR_DURATION_MINUTES: None,
                ATTR_EXTEND: None,
            },
        ),
    )
    assert exhaust_eid in coord.stored_state.excluded_actuators
    assert coord.stored_state.excluded_actuators[exhaust_eid] is None

    # Direct handler call: missing, blank, whitespace, None, or non-string actuator ID
    # fails with translated ServiceValidationError without invoking coordinator mutation.
    with patch.object(
        coord, "async_set_actuator_exclusion", new_callable=AsyncMock
    ) as mock_set_excl:
        for bad_data in (
            {"entity_id": status_eid},
            {"entity_id": status_eid, ATTR_ACTUATOR_ENTITY_ID: None},
            {"entity_id": status_eid, ATTR_ACTUATOR_ENTITY_ID: ""},
            {"entity_id": status_eid, ATTR_ACTUATOR_ENTITY_ID: "   \t\n "},
            {"entity_id": status_eid, ATTR_ACTUATOR_ENTITY_ID: 123},
            {"entity_id": status_eid, ATTR_ACTUATOR_ENTITY_ID: True},
        ):
            with pytest.raises(ServiceValidationError) as err_info:
                await _handle_set_actuator_exclusion(
                    hass, _call(hass, SERVICE_SET_ACTUATOR_EXCLUSION, bad_data)
                )
            assert err_info.value.translation_domain == DOMAIN
            assert err_info.value.translation_key == "actuator_not_managed"
            assert err_info.value.translation_placeholders == {
                "actuator": "",
                "growbox": "Climate Tent",
            }
        mock_set_excl.assert_not_awaited()

    # Direct handler call: invalid booleans and out-of-range/non-finite durations raise vol.Invalid.
    for bad_dur in (0, -1.0, 0.5, 43200.5, True, False, float("nan"), float("inf"), "bad"):
        with pytest.raises(vol.Invalid):
            await _handle_set_actuator_exclusion(
                hass,
                _call(
                    hass,
                    SERVICE_SET_ACTUATOR_EXCLUSION,
                    {
                        "entity_id": status_eid,
                        ATTR_ACTUATOR_ENTITY_ID: exhaust_eid,
                        ATTR_DURATION_MINUTES: bad_dur,
                    },
                ),
            )

    for bad_flag_data in (
        {"entity_id": status_eid, ATTR_ACTUATOR_ENTITY_ID: exhaust_eid, ATTR_EXCLUDED: "maybe"},
        {"entity_id": status_eid, ATTR_ACTUATOR_ENTITY_ID: exhaust_eid, ATTR_EXTEND: "maybe"},
    ):
        with pytest.raises(vol.Invalid):
            await _handle_set_actuator_exclusion(
                hass, _call(hass, SERVICE_SET_ACTUATOR_EXCLUSION, bad_flag_data)
            )


async def test_handle_set_actuator_exclusion_multi_target_dispatch_order(
    hass: HomeAssistant,
) -> None:
    """Multi-target exclusion dispatches across all targeted growboxes in entry_id order."""
    tent_z = await _setup_growbox(
        hass, entry_id="01KRAUT_EXCL_Z", name="Exclusion Tent Z", suffix="excl_z"
    )
    tent_a = await _setup_growbox(
        hass, entry_id="01KRAUT_EXCL_A", name="Exclusion Tent A", suffix="excl_a"
    )

    call_log: list[tuple[str, str, bool, float | None, bool]] = []

    def _make_recorder(entry_id: str) -> AsyncMock:
        async def _record(
            actuator_id: str,
            *,
            excluded: bool = True,
            duration_minutes: float | None = None,
            extend: bool = False,
        ) -> None:
            call_log.append((entry_id, actuator_id, excluded, duration_minutes, extend))

        return AsyncMock(side_effect=_record)

    with (
        patch.object(
            tent_a.runtime_data.coordinator,
            "async_set_actuator_exclusion",
            _make_recorder(tent_a.entry_id),
        ),
        patch.object(
            tent_z.runtime_data.coordinator,
            "async_set_actuator_exclusion",
            _make_recorder(tent_z.entry_id),
        ),
    ):
        await _handle_set_actuator_exclusion(
            hass,
            _call(
                hass,
                SERVICE_SET_ACTUATOR_EXCLUSION,
                {
                    "entity_id": "all",
                    ATTR_ACTUATOR_ENTITY_ID: "  fan.shared_room  ",
                    ATTR_EXCLUDED: "true",
                    ATTR_DURATION_MINUTES: "60",
                    ATTR_EXTEND: "1",
                },
            ),
        )

    assert call_log == [
        (tent_a.entry_id, "fan.shared_room", True, 60.0, True),
        (tent_z.entry_id, "fan.shared_room", True, 60.0, True),
    ]


async def test_handle_shift_lights_on_time_service_and_direct_validation(
    hass: HomeAssistant,
) -> None:
    """Shift service and direct handler validate target_time, step caps, and cancel flags."""
    entry = await _setup_growbox(
        hass,
        entry_id="01KRAUT_SHIFT_1",
        name="Shift Tent",
        suffix="sh1",
        lights_on_time="06:00:00",
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    # Service call: single-target response includes both "shifts" and convenience "shift".
    resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        {
            "entity_id": status_eid,
            ATTR_TARGET_TIME: "08:00:00",
            ATTR_MAX_MINUTES_PER_DAY: 30,
        },
        blocking=True,
        return_response=True,
    )
    assert resp is not None
    assert set(resp.keys()) == {"shifts", "shift"}
    assert resp["shifts"] == [resp["shift"]]
    shift = resp["shift"]
    assert isinstance(shift, dict)
    assert shift["growbox"] == "Shift Tent"
    assert shift["active"] is True
    assert shift["target_time"] == "08:00"
    assert shift["max_minutes_per_day"] == 30

    # Direct handler call: string target_time, whole-float step cap, string cancel="false".
    direct_resp = await _handle_shift_lights_on_time(
        hass,
        _call(
            hass,
            SERVICE_SHIFT_LIGHTS_ON_TIME,
            {
                "entity_id": status_eid,
                ATTR_TARGET_TIME: "09:00",
                ATTR_MAX_MINUTES_PER_DAY: 60.0,
                ATTR_CANCEL: "false",
            },
        ),
    )
    assert direct_resp is not None
    assert set(direct_resp.keys()) == {"shifts", "shift"}
    direct_shift = direct_resp["shift"]
    assert isinstance(direct_shift, dict)
    assert direct_shift["active"] is True
    assert direct_shift["target_time"] == "09:00"
    assert direct_shift["max_minutes_per_day"] == 60

    # Direct handler call: explicit None optional fields fall back cleanly to defaults.
    default_resp = await _handle_shift_lights_on_time(
        hass,
        _call(
            hass,
            SERVICE_SHIFT_LIGHTS_ON_TIME,
            {
                "entity_id": status_eid,
                ATTR_TARGET_TIME: time(10, 0),
                ATTR_MAX_MINUTES_PER_DAY: None,
                ATTR_CANCEL: None,
            },
        ),
    )
    assert default_resp is not None
    default_shift = default_resp["shift"]
    assert isinstance(default_shift, dict)
    assert default_shift["active"] is True
    assert default_shift["target_time"] == "10:00"
    assert default_shift["max_minutes_per_day"] == DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES

    # Direct handler call: cancel="yes" with target_time=None cancels active shift cleanly.
    cancel_resp = await _handle_shift_lights_on_time(
        hass,
        _call(
            hass,
            SERVICE_SHIFT_LIGHTS_ON_TIME,
            {
                "entity_id": status_eid,
                ATTR_TARGET_TIME: None,
                ATTR_CANCEL: "yes",
            },
        ),
    )
    assert cancel_resp is not None
    cancel_shift = cancel_resp["shift"]
    assert isinstance(cancel_shift, dict)
    assert cancel_shift["active"] is False
    assert cancel_shift["cancelled"] is True
    assert coord.stored_state.counters.lights_on_shift is None

    # Missing target_time with cancel=False fails fast before touching coordinators.
    with patch.object(coord, "async_shift_lights_on_time", new_callable=AsyncMock) as mock_shift:
        for missing_data in (
            {"entity_id": status_eid},
            {"entity_id": status_eid, ATTR_TARGET_TIME: None, ATTR_CANCEL: False},
            {"entity_id": "sensor.nonexistent", ATTR_CANCEL: "false"},
        ):
            with pytest.raises(ServiceValidationError) as err_info:
                await _handle_shift_lights_on_time(
                    hass, _call(hass, SERVICE_SHIFT_LIGHTS_ON_TIME, missing_data)
                )
            assert err_info.value.translation_domain == DOMAIN
            assert err_info.value.translation_key == "shift_target_time_required"
        mock_shift.assert_not_awaited()

    # Invalid target_time, max_minutes_per_day, and cancel values raise vol.Invalid directly.
    for bad_time in ("not-a-time", "25:00", 123, True, datetime(2026, 1, 1, 8, 0)):
        with pytest.raises(vol.Invalid):
            await _handle_shift_lights_on_time(
                hass,
                _call(
                    hass,
                    SERVICE_SHIFT_LIGHTS_ON_TIME,
                    {"entity_id": status_eid, ATTR_TARGET_TIME: bad_time},
                ),
            )

    for bad_step in (
        True,
        False,
        30.5,
        float("nan"),
        float("inf"),
        MIN_LIGHTS_ON_SHIFT_STEP_MINUTES - 1,
        MAX_LIGHTS_ON_SHIFT_STEP_MINUTES + 1,
        "bad",
    ):
        with pytest.raises(vol.Invalid):
            await _handle_shift_lights_on_time(
                hass,
                _call(
                    hass,
                    SERVICE_SHIFT_LIGHTS_ON_TIME,
                    {
                        "entity_id": status_eid,
                        ATTR_TARGET_TIME: "08:00",
                        ATTR_MAX_MINUTES_PER_DAY: bad_step,
                    },
                ),
            )

    bad_direct_cancels: tuple[object, ...] = ("maybe", [])
    for bad_cancel in bad_direct_cancels:
        with pytest.raises(vol.Invalid):
            await _handle_shift_lights_on_time(
                hass,
                _call(
                    hass,
                    SERVICE_SHIFT_LIGHTS_ON_TIME,
                    {
                        "entity_id": status_eid,
                        ATTR_TARGET_TIME: "08:00",
                        ATTR_CANCEL: bad_cancel,
                    },
                ),
            )


async def test_handle_shift_lights_on_time_multi_target_omits_singular_key(
    hass: HomeAssistant,
) -> None:
    """Multi-target shift returns ordered 'shifts' list without a singular 'shift' key."""
    # Register in unsorted entry_id order to verify deterministic sorted output.
    tent_z = await _setup_growbox(
        hass,
        entry_id="01KRAUT_SHIFT_Z",
        name="Shift Tent Z",
        suffix="sh_z",
        lights_on_time="06:00:00",
    )
    tent_a = await _setup_growbox(
        hass,
        entry_id="01KRAUT_SHIFT_A",
        name="Shift Tent A",
        suffix="sh_a",
        lights_on_time="07:00:00",
    )

    resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        {
            "entity_id": "all",
            ATTR_TARGET_TIME: "09:00:00",
            ATTR_MAX_MINUTES_PER_DAY: 45,
        },
        blocking=True,
        return_response=True,
    )
    assert resp is not None
    assert set(resp.keys()) == {"shifts"}
    assert "shift" not in resp
    shifts = resp["shifts"]
    assert isinstance(shifts, list)
    assert len(shifts) == 2
    first_shift, second_shift = shifts
    assert isinstance(first_shift, dict)
    assert isinstance(second_shift, dict)
    assert first_shift["growbox"] == "Shift Tent A"
    assert first_shift["current_time"] == "07:00"
    assert first_shift["target_time"] == "09:00"
    assert first_shift["max_minutes_per_day"] == 45
    assert second_shift["growbox"] == "Shift Tent Z"
    assert second_shift["current_time"] == "06:00"
    assert second_shift["target_time"] == "09:00"
    assert second_shift["max_minutes_per_day"] == 45
    assert tent_a.runtime_data.coordinator.stored_state.counters.lights_on_shift is not None
    assert tent_z.runtime_data.coordinator.stored_state.counters.lights_on_shift is not None

    cancel_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        {"entity_id": "all", ATTR_CANCEL: True},
        blocking=True,
        return_response=True,
    )
    assert cancel_resp is not None
    assert set(cancel_resp.keys()) == {"shifts"}
    cancel_shifts = cancel_resp["shifts"]
    assert isinstance(cancel_shifts, list)
    assert len(cancel_shifts) == 2
    cancel_a, cancel_z = cancel_shifts
    assert isinstance(cancel_a, dict)
    assert isinstance(cancel_z, dict)
    assert [cancel_a["growbox"], cancel_z["growbox"]] == ["Shift Tent A", "Shift Tent Z"]
    assert cancel_a["active"] is False
    assert cancel_a["cancelled"] is True
    assert cancel_z["active"] is False
    assert cancel_z["cancelled"] is True
    assert tent_a.runtime_data.coordinator.stored_state.counters.lights_on_shift is None
    assert tent_z.runtime_data.coordinator.stored_state.counters.lights_on_shift is None
