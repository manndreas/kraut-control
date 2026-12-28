"""Unit and integration tests for ``coordinator.exclusions``."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import Event, HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import ClimateActuatorAdapter
from custom_components.kraut_control.const import (
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import exclusions as excl_mod
from custom_components.kraut_control.coordinator.exclusions import (
    async_set_actuator_exclusion,
    async_sync_room_exclusions_to_siblings,
)
from custom_components.kraut_control.engine import ActuatorCommand, ActuatorRole, PriorityTier

from ._helpers import get_shared_room, make_growbox_entry

_PLUS_2 = timezone(timedelta(hours=2))


def _listen_activity_events(
    hass: HomeAssistant,
) -> tuple[list[Event[dict[str, Any]]], Callable[[], None]]:
    """Attach a synchronous ``@callback`` listener to avoid executor-thread timing races."""
    events: list[Event[dict[str, Any]]] = []

    @callback
    def _capture(event: Event[dict[str, Any]]) -> None:
        events.append(event)

    return events, hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _capture)


def _register_noop_services(hass: HomeAssistant) -> None:
    async def _noop(_call: ServiceCall) -> None:
        return None

    for dom, srvs in (
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("switch", ("turn_on", "turn_off")),
        ("select", ("select_option",)),
        ("climate", ("turn_on", "turn_off", "set_hvac_mode", "set_temperature")),
        ("cover", ("open_cover", "close_cover", "set_cover_position")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)


async def _setup_tent(
    hass: HomeAssistant,
    *,
    name: str,
    entry_id: str,
    temp_sensor: str,
    rh_sensor: str,
    exhaust_fan: str | None = None,
    heater: str | None = None,
    cooler: str | None = None,
    room_name: str | None = None,
    room_vent: str | None = None,
    room_cover: str | None = None,
    room_temp_sensor: str | None = None,
) -> MockConfigEntry:
    hass.states.async_set(temp_sensor, "24.5")
    hass.states.async_set(rh_sensor, "55.0")
    if exhaust_fan is not None:
        hass.states.async_set(exhaust_fan, "on", {"percentage": 35, "supported_features": 1})
    if heater is not None:
        hass.states.async_set(
            heater,
            "off",
            {"hvac_modes": ["off", "heat", "cool"], "temperature": 22.0},
        )
    if cooler is not None and cooler != heater:
        hass.states.async_set(
            cooler,
            "off",
            {"hvac_modes": ["off", "cool"], "temperature": 22.0},
        )
    subentries: list[dict[str, Any]] = []
    if room_name is not None:
        assert room_temp_sensor is not None
        hass.states.async_set(room_temp_sensor, "21.5")
        room_data: dict[str, Any] = {
            CONF_ROOM_NAME: room_name,
            CONF_ROOM_TEMP_SENSORS: [room_temp_sensor],
        }
        if room_vent is not None:
            hass.states.async_set(
                room_vent,
                "low",
                {"options": ["inactive", "low", "medium", "high"]},
            )
            room_data[CONF_ROOM_VENTILATION_ENTITY] = room_vent
        if room_cover is not None:
            hass.states.async_set(room_cover, "open")
            room_data[CONF_SHADING_COVERS] = [room_cover]
        subentries.append(
            {
                "subentry_id": f"{entry_id}_lr",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": room_name,
                "unique_id": f"lr_{room_name.lower().replace(' ', '_')}",
                "data": room_data,
            }
        )

    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=entry_id.lower(),
        name=name,
        temp_sensors=(temp_sensor,),
        humidity_sensors=(rh_sensor,),
        exhaust_fan=exhaust_fan,
        heater=heater,
        cooler=cooler,
        subentries_data=subentries or None,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_public_exports_and_pure_helpers() -> None:
    """Verify explicit exports and timezone/overflow/pruning helper contracts."""
    assert set(excl_mod.__all__) == {
        "async_set_actuator_exclusion",
        "async_sync_room_exclusions_to_siblings",
    }

    t_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    t_naive = datetime(2026, 6, 15, 12, 0)
    t_plus2 = datetime(2026, 6, 15, 14, 0, tzinfo=_PLUS_2)
    t_later = datetime(2026, 6, 15, 12, 30, tzinfo=UTC)

    assert excl_mod._same_optional_utc(None, None) is True
    assert excl_mod._same_optional_utc(None, t_utc) is False
    assert excl_mod._same_optional_utc(t_utc, None) is False
    assert excl_mod._same_optional_utc(t_naive, t_utc) is True
    assert excl_mod._same_optional_utc(t_plus2, t_utc) is True
    assert excl_mod._same_optional_utc(t_utc, t_later) is False

    assert excl_mod._same_stored_utc(None, None) is True
    assert excl_mod._same_stored_utc(None, t_utc) is False
    assert excl_mod._same_stored_utc(t_utc, t_utc) is True
    assert excl_mod._same_stored_utc(t_utc, t_later) is False
    assert excl_mod._same_stored_utc(t_naive, t_utc) is False
    assert excl_mod._same_stored_utc(t_plus2, t_utc) is False

    assert excl_mod._safe_add_delta(t_utc, timedelta(minutes=15)) == datetime(
        2026, 6, 15, 12, 15, tzinfo=UTC
    )
    near_max = datetime.max.replace(tzinfo=UTC) - timedelta(minutes=5)
    assert excl_mod._safe_add_delta(near_max, timedelta(minutes=30)) == datetime.max.replace(
        tzinfo=UTC
    )

    assert excl_mod._latest_utc(None, None) is None
    assert excl_mod._latest_utc(t_later, None, t_naive, t_plus2) == t_later
    assert excl_mod._latest_utc(t_naive, t_later) == t_later

    assert (
        excl_mod._format_exclusion_detail(excluded=False, until_utc=t_later, now_utc=t_utc) is None
    )
    assert (
        excl_mod._format_exclusion_detail(excluded=True, until_utc=None, now_utc=t_utc)
        == "indefinite"
    )
    assert (
        excl_mod._format_exclusion_detail(
            excluded=True,
            until_utc=datetime(2026, 6, 15, 12, 30),
            now_utc=t_utc,
        )
        == "30"
    )
    assert (
        excl_mod._format_exclusion_detail(
            excluded=True,
            until_utc=datetime(2026, 6, 15, 14, 45, tzinfo=_PLUS_2),
            now_utc=t_naive,
        )
        == "45"
    )
    assert (
        excl_mod._format_exclusion_detail(
            excluded=True,
            until_utc=t_utc - timedelta(minutes=5),
            now_utc=t_utc,
        )
        == "1"
    )

    excluded_map: dict[str, datetime | None] = {
        "fan.perm": None,
        "fan.future": t_later,
        "fan.exact": t_naive,
        "fan.past": t_utc - timedelta(minutes=1),
    }
    pruned = excl_mod._prune_expired_exclusions(excluded_map, now_utc=t_utc)
    assert set(pruned) == {"fan.exact", "fan.past"}
    assert excluded_map == {"fan.perm": None, "fan.future": t_later}
    assert excl_mod._prune_expired_exclusions(excluded_map, now_utc=t_utc) == []

    assert excl_mod._normalize_sync_actuator_ids(None, None) == ()
    assert excl_mod._normalize_sync_actuator_ids("   ", ["  "]) == ()
    assert excl_mod._normalize_sync_actuator_ids(" fan.a ", ["fan.a", "fan.b", " "]) == (
        "fan.a",
        "fan.b",
    )
    assert excl_mod._normalize_sync_actuator_ids(None, ("fan.x", "fan.x", "fan.y")) == (
        "fan.x",
        "fan.y",
    )

    pop_target: dict[str, datetime | None] = {"fan.a": None, "fan.b": t_later}
    assert excl_mod._pop_present_keys(pop_target, ()) is False
    assert excl_mod._pop_present_keys(pop_target, ("fan.missing",)) is False
    assert excl_mod._pop_present_keys(pop_target, ("fan.a", "fan.missing")) is True
    assert pop_target == {"fan.b": t_later}


def test_resolve_matching_adapter_ids_case_whitespace_and_dual_role() -> None:
    """Resolve adapter keys case-insensitively and expand dual-role aliases atomically."""
    dummy = object()
    adapters: dict[str, Any] = {
        "fan.exhaust": dummy,
        "climate.dual": dummy,
        "cooler:climate.dual": dummy,
        "cooler:climate.solo": dummy,
        "Fan.Mixed_Room": dummy,
    }

    assert excl_mod._resolve_matching_adapter_ids(adapters, "") == []
    assert excl_mod._resolve_matching_adapter_ids(adapters, "fan.unknown") == []
    assert excl_mod._resolve_matching_adapter_ids(adapters, "bogus:fan.exhaust") == []
    assert excl_mod._resolve_matching_adapter_ids(adapters, "FAN.EXHAUST") == ["fan.exhaust"]
    assert excl_mod._resolve_matching_adapter_ids(adapters, "fan.mixed_room") == ["Fan.Mixed_Room"]
    assert excl_mod._resolve_matching_adapter_ids(adapters, "climate.dual") == [
        "climate.dual",
        "cooler:climate.dual",
    ]
    assert excl_mod._resolve_matching_adapter_ids(adapters, "COOLER:CLIMATE.DUAL") == [
        "climate.dual",
        "cooler:climate.dual",
    ]
    assert excl_mod._resolve_matching_adapter_ids(adapters, "climate.solo") == [
        "cooler:climate.solo"
    ]
    assert excl_mod._resolve_matching_adapter_ids(adapters, "cooler:climate.solo") == [
        "cooler:climate.solo"
    ]


async def test_tent_exclusion_indefinite_timed_pruning_and_resume(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify indefinite/timed tent exclusions, expired pruning, debouncer reset, and events."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    _register_noop_services(hass)

    entry = await _setup_tent(
        hass,
        name="Alpha Tent",
        entry_id="01KRAUTEXCLTENT00000001",
        temp_sensor="sensor.ex1_t",
        rh_sensor="sensor.ex1_h",
        exhaust_fan="fan.ex1_exh",
    )
    coord = entry.runtime_data.coordinator

    events, unsub = _listen_activity_events(hass)
    try:
        now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
        # Seed a manual hold on fan.ex1_exh, an expired exclusion on another key, and debouncer history.
        coord.override_tracker.restore_holds({"fan.ex1_exh": now + timedelta(minutes=20)})
        coord.stored_state.manual_holds["fan.ex1_exh"] = now + timedelta(minutes=20)
        coord.stored_state.excluded_actuators["switch.expired_aux"] = datetime(2026, 6, 15, 11, 0)
        coord.stored_state.excluded_actuators["switch.active_aux"] = None
        coord.activity.debouncer.record_logged_command(
            ActuatorCommand(
                actuator_id="fan.ex1_exh",
                role=ActuatorRole.EXHAUST_FAN,
                turn_on=True,
                level_pct=40.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="passive_exhaust_cooling",
            )
        )
        coord.activity.debouncer.record_logged_command(
            ActuatorCommand(
                actuator_id="switch.expired_aux",
                role=ActuatorRole.EXHAUST_FAN,
                turn_on=True,
                level_pct=50.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="passive_exhaust_cooling",
            )
        )

        events.clear()
        await async_set_actuator_exclusion(coord, "  FAN.EX1_EXH  ", excluded=True)

        assert coord.stored_state.excluded_actuators["fan.ex1_exh"] is None
        assert "switch.expired_aux" not in coord.stored_state.excluded_actuators
        assert "fan.ex1_exh" not in coord.stored_state.manual_holds
        assert coord.override_tracker.is_excluded("fan.ex1_exh", now_utc=now) is True
        assert coord.override_tracker.is_on_hold("fan.ex1_exh", now_utc=now) is False
        assert coord.activity.debouncer.will_log_command(
            ActuatorCommand(
                actuator_id="switch.expired_aux",
                role=ActuatorRole.EXHAUST_FAN,
                turn_on=True,
                level_pct=50.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="passive_exhaust_cooling",
            )
        )
        excl_events = [e for e in events if e.data.get("kind") == "actuator_exclusion"]
        assert len(excl_events) == 1
        assert excl_events[0].data["reason_key"] == "actuator_excluded"
        assert excl_events[0].data["role"] == ActuatorRole.EXHAUST_FAN.value
        assert excl_events[0].data["target_entity_id"] == "fan.ex1_exh"
        assert excl_events[0].data["detail"] == "indefinite"

        # Timed exclusion replaces indefinite exclusion and reports remaining minutes.
        events.clear()
        await async_set_actuator_exclusion(coord, "fan.ex1_exh", excluded=True, duration_minutes=45)
        assert coord.stored_state.excluded_actuators["fan.ex1_exh"] == now + timedelta(minutes=45)
        excl_events = [e for e in events if e.data.get("kind") == "actuator_exclusion"]
        assert len(excl_events) == 1
        assert excl_events[0].data["detail"] == "45"

        # Resuming ignores duration_minutes, clears tracker & store, and omits detail.
        events.clear()
        await async_set_actuator_exclusion(
            coord, "fan.ex1_exh", excluded=False, duration_minutes=90
        )
        assert "fan.ex1_exh" not in coord.stored_state.excluded_actuators
        assert coord.override_tracker.is_excluded("fan.ex1_exh", now_utc=now) is False
        excl_events = [e for e in events if e.data.get("kind") == "actuator_exclusion"]
        assert len(excl_events) == 1
        assert excl_events[0].data["reason_key"] == "actuator_resumed"
        assert "detail" not in excl_events[0].data
    finally:
        unsub()


async def test_tent_dual_role_exclusion_role_prefix_and_extend_stacking(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Role-prefixed input excludes all roles together and extends from the latest deadline."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    _register_noop_services(hass)

    entry = await _setup_tent(
        hass,
        name="Dual Tent",
        entry_id="01KRAUTEXCLDUAL00000001",
        temp_sensor="sensor.ex2_t",
        rh_sensor="sensor.ex2_h",
        heater="climate.ex2_split",
        cooler="climate.ex2_split",
    )
    coord = entry.runtime_data.coordinator
    assert "climate.ex2_split" in coord.adapters
    assert "cooler:climate.ex2_split" in coord.adapters

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    events, unsub = _listen_activity_events(hass)
    try:
        # Exclude via uppercase role-prefixed alias -> both roles excluded atomically.
        await async_set_actuator_exclusion(
            coord, "COOLER:CLIMATE.EX2_SPLIT", excluded=True, duration_minutes=30
        )
        first_until = now + timedelta(minutes=30)
        assert coord.stored_state.excluded_actuators["climate.ex2_split"] == first_until
        assert coord.stored_state.excluded_actuators["cooler:climate.ex2_split"] == first_until
        excl_events = [e for e in events if e.data.get("kind") == "actuator_exclusion"]
        assert excl_events[-1].data["target_entity_id"] == "climate.ex2_split"
        assert excl_events[-1].data["detail"] == "30"

        # Patch hold_until to return a later naive deadline so extend picks max across
        # roles and holds while normalizing naive timestamps safely via ensure_utc.
        orig_hold_until = coord.override_tracker.hold_until

        def _naive_hold_until(act_id: str, *, now_utc: datetime | None = None) -> datetime | None:
            if act_id == "climate.ex2_split":
                return datetime(2026, 6, 15, 12, 50)
            result: datetime | None = orig_hold_until(act_id, now_utc=now_utc)
            return result

        with patch.object(coord.override_tracker, "hold_until", side_effect=_naive_hold_until):
            await async_set_actuator_exclusion(
                coord, "climate.ex2_split", excluded=True, duration_minutes=20, extend=True
            )
        expected = now + timedelta(minutes=70)
        assert coord.stored_state.excluded_actuators["climate.ex2_split"] == expected
        assert coord.stored_state.excluded_actuators["cooler:climate.ex2_split"] == expected
        assert coord.override_tracker.is_on_hold("climate.ex2_split", now_utc=now) is False

        # Extending with duration_minutes=None converts cleanly to indefinite.
        await async_set_actuator_exclusion(
            coord, "climate.ex2_split", excluded=True, duration_minutes=None, extend=True
        )
        assert coord.stored_state.excluded_actuators["climate.ex2_split"] is None
        assert coord.stored_state.excluded_actuators["cooler:climate.ex2_split"] is None

        # Extending when currently indefinite (no finite deadline) starts from now_utc.
        await async_set_actuator_exclusion(
            coord, "climate.ex2_split", excluded=True, duration_minutes=15, extend=True
        )
        assert coord.stored_state.excluded_actuators["climate.ex2_split"] == now + timedelta(
            minutes=15
        )

        # Resuming via role-prefixed alias clears both roles.
        await async_set_actuator_exclusion(coord, "cooler:climate.ex2_split", excluded=False)
        assert "climate.ex2_split" not in coord.stored_state.excluded_actuators
        assert "cooler:climate.ex2_split" not in coord.stored_state.excluded_actuators

        # Extending when neither excluded nor held starts from now_utc.
        await async_set_actuator_exclusion(
            coord, "climate.ex2_split", excluded=True, duration_minutes=10, extend=True
        )
        assert coord.stored_state.excluded_actuators["climate.ex2_split"] == now + timedelta(
            minutes=10
        )
    finally:
        unsub()


async def test_duration_sanitization_and_validation_errors(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Sanitize invalid durations cleanly and raise translated ServiceValidationError."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    _register_noop_services(hass)

    entry = await _setup_tent(
        hass,
        name="Validate Tent",
        entry_id="01KRAUTEXCLVAL000000001",
        temp_sensor="sensor.ex3_t",
        rh_sensor="sensor.ex3_h",
        exhaust_fan="fan.ex3_exh",
    )
    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # Zero, negative, non-finite, and bool durations clamp to the 1-minute floor.
    bad_durations: tuple[Any, ...] = (
        0,
        0.0,
        -15.0,
        float("nan"),
        float("inf"),
        float("-inf"),
        True,
        False,
    )
    for bad in bad_durations:
        await async_set_actuator_exclusion(
            coord, "fan.ex3_exh", excluded=True, duration_minutes=bad
        )
        assert coord.stored_state.excluded_actuators["fan.ex3_exh"] == now + timedelta(minutes=1)

    # Huge finite duration clamps to the 1-year (525,600 min) ceiling.
    await async_set_actuator_exclusion(
        coord, "fan.ex3_exh", excluded=True, duration_minutes=10_000_000.0
    )
    assert coord.stored_state.excluded_actuators["fan.ex3_exh"] == now + timedelta(
        minutes=525_600.0
    )

    # Unmanaged IDs, whitespace-only IDs, and bogus role prefixes fail before any save/refresh.
    with (
        patch.object(coord.store, "async_save", new_callable=AsyncMock) as save_mock,
        patch.object(coord, "async_refresh", new_callable=AsyncMock) as refresh_mock,
    ):
        for raw_bad, expected_placeholder in (
            ("switch.unknown", "switch.unknown"),
            ("   ", ""),
            ("bogus:fan.ex3_exh", "bogus:fan.ex3_exh"),
        ):
            with pytest.raises(ServiceValidationError) as err_info:
                await async_set_actuator_exclusion(coord, raw_bad, excluded=True)
            err = err_info.value
            assert err.translation_domain == DOMAIN
            assert err.translation_key == "actuator_not_managed"
            assert err.translation_placeholders == {
                "actuator": expected_placeholder,
                "growbox": "Validate Tent",
            }
        save_mock.assert_not_awaited()
        refresh_mock.assert_not_awaited()


def test_validation_error_translation_keys_match_strings() -> None:
    """Verify ``actuator_not_managed`` translation placeholders across strings and locales."""
    repo_root = Path(__file__).resolve().parents[3]
    for rel_path in (
        "custom_components/kraut_control/strings.json",
        "custom_components/kraut_control/translations/en.json",
        "custom_components/kraut_control/translations/de.json",
    ):
        payload = json.loads((repo_root / rel_path).read_text(encoding="utf-8"))
        msg = payload["exceptions"]["actuator_not_managed"]["message"]
        assert "{actuator}" in msg
        assert "{growbox}" in msg


async def test_primary_persistence_rollback_on_save_failure_tent_and_room(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Failed primary store saves leave stored state, trackers, arbiter, and logbook untouched."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    _register_noop_services(hass)

    entry_a = await _setup_tent(
        hass,
        name="Rollback Tent A",
        entry_id="01KRAUTEXCLRB0000000001",
        temp_sensor="sensor.ex4a_t",
        rh_sensor="sensor.ex4a_h",
        exhaust_fan="fan.ex4a_exh",
        room_name="Rollback Room",
        room_vent="select.ex4_kwl",
        room_temp_sensor="sensor.ex4_room_t",
    )
    entry_b = await _setup_tent(
        hass,
        name="Rollback Tent B",
        entry_id="01KRAUTEXCLRB0000000002",
        temp_sensor="sensor.ex4b_t",
        rh_sensor="sensor.ex4b_h",
        room_name="Rollback Room",
        room_vent="select.ex4_kwl",
        room_temp_sensor="sensor.ex4_room_t",
    )
    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) Tent actuator rollback on OSError and CancelledError preserves holds & debouncer.
    hold_until = now + timedelta(minutes=25)
    coord_a.override_tracker.restore_holds({"fan.ex4a_exh": hold_until})
    coord_a.stored_state.manual_holds["fan.ex4a_exh"] = hold_until
    excluded_dict_ref = coord_a.stored_state.excluded_actuators
    holds_dict_ref = coord_a.stored_state.manual_holds
    coord_a.activity.debouncer.record_logged_command(
        ActuatorCommand(
            actuator_id="fan.ex4a_exh",
            role=ActuatorRole.EXHAUST_FAN,
            turn_on=True,
            level_pct=35.0,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="passive_exhaust_cooling",
        )
    )
    events, unsub = _listen_activity_events(hass)
    try:
        for exc_cls in (OSError, asyncio.CancelledError):
            events.clear()
            with (
                patch.object(
                    coord_a.store, "async_save", new=AsyncMock(side_effect=exc_cls("disk full"))
                ),
                patch.object(coord_a, "async_refresh", new_callable=AsyncMock) as refresh_mock,
                pytest.raises(exc_cls),
            ):
                await async_set_actuator_exclusion(
                    coord_a, "fan.ex4a_exh", excluded=True, duration_minutes=30
                )
            assert coord_a.stored_state.excluded_actuators is excluded_dict_ref
            assert coord_a.stored_state.manual_holds is holds_dict_ref
            assert "fan.ex4a_exh" not in coord_a.stored_state.excluded_actuators
            assert coord_a.stored_state.manual_holds == {"fan.ex4a_exh": hold_until}
            assert coord_a.override_tracker.is_excluded("fan.ex4a_exh", now_utc=now) is False
            assert coord_a.override_tracker.hold_until("fan.ex4a_exh", now_utc=now) == hold_until
            assert not coord_a.activity.debouncer.will_log_command(
                ActuatorCommand(
                    actuator_id="fan.ex4a_exh",
                    role=ActuatorRole.EXHAUST_FAN,
                    turn_on=True,
                    level_pct=35.0,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                    reason_key="passive_exhaust_cooling",
                )
            )
            assert not [e for e in events if e.data.get("kind") == "actuator_exclusion"]
            refresh_mock.assert_not_awaited()

        # 2) Shared Lung-Room rollback preserves transient ventilation snapshot & sibling store.
        room_rt = get_shared_room(coord_a)
        assert room_rt.ventilation_adapter is not None
        room_rt.ventilation_adapter.capture_transient_snapshot()
        assert room_rt.ventilation_adapter.has_transient_snapshot is True

        events.clear()
        with (
            patch.object(
                coord_a.store,
                "async_save",
                new=AsyncMock(side_effect=HomeAssistantError("store write failed")),
            ),
            pytest.raises(HomeAssistantError),
        ):
            await async_set_actuator_exclusion(coord_a, "select.ex4_kwl", excluded=True)

        assert "select.ex4_kwl" not in coord_a.stored_state.excluded_actuators
        assert "select.ex4_kwl" not in coord_b.stored_state.excluded_actuators
        assert coord_a.active_room_exclusions(now_utc=now) == {}
        assert room_rt.ventilation_adapter.has_transient_snapshot is True
        assert not [e for e in events if e.data.get("kind") == "actuator_exclusion"]
    finally:
        unsub()


async def test_concurrent_extend_serialized_under_tick_lock(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Concurrent +30 min extensions serialize under tick_lock without losing updates."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    _register_noop_services(hass)

    entry = await _setup_tent(
        hass,
        name="Race Tent",
        entry_id="01KRAUTEXCLCONC00000001",
        temp_sensor="sensor.ex5_t",
        rh_sensor="sensor.ex5_h",
        exhaust_fan="fan.ex5_exh",
    )
    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    orig_save = coord.store.async_save
    first_save_entered = asyncio.Event()
    allow_first_save = asyncio.Event()
    save_calls = 0

    async def _gated_save(state: Any) -> None:
        nonlocal save_calls
        save_calls += 1
        if save_calls == 1:
            first_save_entered.set()
            await allow_first_save.wait()
        await orig_save(state)

    with (
        patch.object(coord.store, "async_save", side_effect=_gated_save),
        patch.object(coord, "async_refresh", new_callable=AsyncMock),
    ):
        task1 = asyncio.create_task(
            async_set_actuator_exclusion(
                coord, "fan.ex5_exh", excluded=True, duration_minutes=30, extend=True
            )
        )
        await first_save_entered.wait()
        task2 = asyncio.create_task(
            async_set_actuator_exclusion(
                coord, "fan.ex5_exh", excluded=True, duration_minutes=30, extend=True
            )
        )
        await asyncio.sleep(0)
        allow_first_save.set()
        await asyncio.gather(task1, task2)

    assert coord.stored_state.excluded_actuators["fan.ex5_exh"] == now + timedelta(minutes=60)


async def test_shared_lung_room_exclusion_extend_holds_and_multi_role_sync(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Shared Lung-Room exclusions handle case matching, extend, hold resume, and multi-role keys."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    _register_noop_services(hass)

    entry_a = await _setup_tent(
        hass,
        name="Room Tent A",
        entry_id="01KRAUTEXCLRM0000000001",
        temp_sensor="sensor.ex6a_t",
        rh_sensor="sensor.ex6a_h",
        exhaust_fan="fan.ex6a_exh",
        room_name="Shared Room Six",
        room_vent="select.ex6_kwl",
        room_cover="cover.ex6_shade",
        room_temp_sensor="sensor.ex6_room_t",
    )
    entry_b = await _setup_tent(
        hass,
        name="Room Tent B",
        entry_id="01KRAUTEXCLRM0000000002",
        temp_sensor="sensor.ex6b_t",
        rh_sensor="sensor.ex6b_h",
        exhaust_fan="fan.ex6b_exh",
        room_name="Shared Room Six",
        room_vent="select.ex6_kwl",
        room_cover="cover.ex6_shade",
        room_temp_sensor="sensor.ex6_room_t",
    )
    entry_other = await _setup_tent(
        hass,
        name="Other Room Tent",
        entry_id="01KRAUTEXCLRM0000000003",
        temp_sensor="sensor.ex6c_t",
        rh_sensor="sensor.ex6c_h",
        room_name="Unrelated Room",
        room_vent="select.ex6_other_kwl",
        room_temp_sensor="sensor.ex6_other_room_t",
    )
    entry_solo = await _setup_tent(
        hass,
        name="No Room Tent",
        entry_id="01KRAUTEXCLRM0000000004",
        temp_sensor="sensor.ex6d_t",
        rh_sensor="sensor.ex6d_h",
    )

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    coord_other = entry_other.runtime_data.coordinator
    coord_solo = entry_solo.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) Uppercase + whitespace room actuator excludes canonical key & syncs only same-room sibling.
    await async_set_actuator_exclusion(
        coord_a, "  SELECT.EX6_KWL  ", excluded=True, duration_minutes=45
    )
    first_until = now + timedelta(minutes=45)
    assert coord_a.stored_state.excluded_actuators["select.ex6_kwl"] == first_until
    assert coord_b.stored_state.excluded_actuators["select.ex6_kwl"] == first_until
    assert "select.ex6_kwl" not in coord_other.stored_state.excluded_actuators
    assert "select.ex6_kwl" not in coord_solo.stored_state.excluded_actuators

    # 2) Extending stacks onto the active room exclusion and updates sibling B.
    await async_set_actuator_exclusion(
        coord_a, "select.ex6_kwl", excluded=True, duration_minutes=30, extend=True
    )
    extended_until = now + timedelta(minutes=75)
    assert coord_a.stored_state.excluded_actuators["select.ex6_kwl"] == extended_until
    assert coord_b.stored_state.excluded_actuators["select.ex6_kwl"] == extended_until

    # 3) Resuming clears exclusion in arbiter, primary, and sibling B.
    await async_set_actuator_exclusion(coord_a, "select.ex6_kwl", excluded=False)
    assert "select.ex6_kwl" not in coord_a.stored_state.excluded_actuators
    assert "select.ex6_kwl" not in coord_b.stored_state.excluded_actuators
    assert coord_a.active_room_exclusions(now_utc=now) == {}

    # 4) Resuming a room actuator that is ONLY on a manual hold refreshes sibling without saving.
    room_rt = get_shared_room(coord_a)
    hold_deadline = now + timedelta(minutes=25)
    room_rt.override_tracker.restore_holds({"select.ex6_kwl": hold_deadline}, now_utc=now)
    await coord_b.async_refresh()
    assert coord_b.data is not None
    assert "select.ex6_kwl" in coord_b.data.room_manual_holds
    with (
        patch.object(coord_b.store, "async_save", new_callable=AsyncMock) as sibling_save,
        patch.object(coord_b, "async_refresh", wraps=coord_b.async_refresh) as sibling_refresh,
    ):
        await async_set_actuator_exclusion(coord_a, "select.ex6_kwl", excluded=False)
    sibling_save.assert_not_awaited()
    sibling_refresh.assert_awaited_once()
    assert coord_b.data.room_manual_holds == {}

    # 5) Extending an active room manual hold stacks onto the hold deadline.
    room_rt.override_tracker.restore_holds({"cover.ex6_shade": hold_deadline}, now_utc=now)
    await async_set_actuator_exclusion(
        coord_a, "cover.ex6_shade", excluded=True, duration_minutes=20, extend=True
    )
    assert coord_a.stored_state.excluded_actuators["cover.ex6_shade"] == now + timedelta(minutes=45)

    # 6) Multi-role keys in room.adapters exclude & clear all co-located keys together.
    hass.states.async_set(
        "climate.ex6_room_ac",
        "off",
        {"hvac_modes": ["off", "heat", "cool"], "temperature": 22.0},
    )
    room_rt.adapters["climate.ex6_room_ac"] = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.ex6_room_ac",
        role=ActuatorRole.HEATER,
        entity_id="climate.ex6_room_ac",
        override_tracker=room_rt.override_tracker,
    )
    room_rt.adapters["cooler:climate.ex6_room_ac"] = ClimateActuatorAdapter(
        hass,
        actuator_id="cooler:climate.ex6_room_ac",
        role=ActuatorRole.COOLER,
        entity_id="climate.ex6_room_ac",
        override_tracker=room_rt.override_tracker,
    )
    await async_set_actuator_exclusion(
        coord_a, "cooler:climate.ex6_room_ac", excluded=True, duration_minutes=15
    )
    ac_until = now + timedelta(minutes=15)
    assert coord_a.stored_state.excluded_actuators["climate.ex6_room_ac"] == ac_until
    assert coord_a.stored_state.excluded_actuators["cooler:climate.ex6_room_ac"] == ac_until
    assert coord_b.stored_state.excluded_actuators["climate.ex6_room_ac"] == ac_until
    assert coord_b.stored_state.excluded_actuators["cooler:climate.ex6_room_ac"] == ac_until

    await async_set_actuator_exclusion(coord_a, "climate.ex6_room_ac", excluded=False)
    assert "climate.ex6_room_ac" not in coord_b.stored_state.excluded_actuators
    assert "cooler:climate.ex6_room_ac" not in coord_b.stored_state.excluded_actuators


async def test_sibling_sync_noop_stale_cache_filtering_unloading_and_save_failures(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Cover every sibling sync edge case: no-ops, naive upgrade, unloading, and save faults."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    _register_noop_services(hass)

    entry_a = await _setup_tent(
        hass,
        name="Sync Tent A",
        entry_id="01KRAUTEXCLSYNC00000001",
        temp_sensor="sensor.ex7a_t",
        rh_sensor="sensor.ex7a_h",
        exhaust_fan="fan.ex7a_exh",
        room_name="Sync Room",
        room_vent="select.ex7_kwl",
        room_temp_sensor="sensor.ex7_room_t",
    )
    entry_b = await _setup_tent(
        hass,
        name="Sync Tent B",
        entry_id="01KRAUTEXCLSYNC00000002",
        temp_sensor="sensor.ex7b_t",
        rh_sensor="sensor.ex7b_h",
        exhaust_fan="fan.ex7b_exh",
        room_name="Sync Room",
        room_vent="select.ex7_kwl",
        room_temp_sensor="sensor.ex7_room_t",
    )
    entry_c = await _setup_tent(
        hass,
        name="Sync Tent C",
        entry_id="01KRAUTEXCLSYNC00000003",
        temp_sensor="sensor.ex7c_t",
        rh_sensor="sensor.ex7c_h",
        room_name="Sync Room",
        room_vent="select.ex7_kwl",
        room_temp_sensor="sensor.ex7_room_t",
    )
    entry_no_room = await _setup_tent(
        hass,
        name="Sync No Room",
        entry_id="01KRAUTEXCLSYNC00000004",
        temp_sensor="sensor.ex7d_t",
        rh_sensor="sensor.ex7d_h",
    )
    # Add an unloaded entry sharing the domain so _iter_loaded_room_siblings exercises state check.
    unloaded_entry = make_growbox_entry(
        entry_id="01KRAUTEXCLSYNC00000005",
        unique_id="01krautexclsync00000005",
        name="Unloaded Tent",
        temp_sensors=("sensor.ex7e_t",),
        humidity_sensors=("sensor.ex7e_h",),
    )
    unloaded_entry.add_to_hass(hass)
    assert unloaded_entry.state is ConfigEntryState.NOT_LOADED

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    coord_c = entry_c.runtime_data.coordinator
    coord_no_room = entry_no_room.runtime_data.coordinator
    deadline_naive = datetime(2026, 6, 15, 13, 0)
    deadline_utc = datetime(2026, 6, 15, 13, 0, tzinfo=UTC)

    # 1) Early exits: no room_key, or empty actuator IDs without cleared_all_room.
    assert await async_sync_room_exclusions_to_siblings(coord_no_room, cleared_all_room=True) == []
    assert await async_sync_room_exclusions_to_siblings(coord_a, actuator_id=None) == []
    assert await async_sync_room_exclusions_to_siblings(coord_a, actuator_id="   ") == []

    # 2) Non-KrautControlRuntimeData on a loaded entry is skipped safely.
    saved_runtime_d = entry_no_room.runtime_data
    try:
        entry_no_room.runtime_data = None
        synced = await async_sync_room_exclusions_to_siblings(
            coord_a, actuator_id="select.ex7_kwl", excluded=True, until_utc=deadline_naive
        )
        assert set(synced) == {coord_b, coord_c}
        assert coord_b.stored_state.excluded_actuators["select.ex7_kwl"] == deadline_utc
        assert coord_b.stored_state.excluded_actuators["select.ex7_kwl"].tzinfo is UTC
    finally:
        entry_no_room.runtime_data = saved_runtime_d

    # 3) Identical UTC exclusion is a no-op save; stale cached data still triggers refresh,
    # whereas synced cached data skips refresh too (and data=None skips refresh).
    coord_b.data = replace(
        coord_b.data,
        room_exclusions={"select.ex7_kwl": deadline_utc},
        room_manual_holds={},
    )
    coord_c.data = replace(
        coord_c.data,
        room_exclusions={},
        room_manual_holds={},
    )
    with (
        patch.object(coord_b.store, "async_save", new_callable=AsyncMock) as save_b,
        patch.object(coord_c.store, "async_save", new_callable=AsyncMock) as save_c,
    ):
        synced_again = await async_sync_room_exclusions_to_siblings(
            coord_a, actuator_id="select.ex7_kwl", excluded=True, until_utc=deadline_utc
        )
    save_b.assert_not_awaited()
    save_c.assert_not_awaited()
    assert synced_again == [coord_c]

    # When sibling has data=None and unchanged store, no refresh is requested.
    orig_c_data = coord_c.data
    coord_c.data = None
    assert (
        await async_sync_room_exclusions_to_siblings(
            coord_a, actuator_id="select.ex7_kwl", excluded=True, until_utc=deadline_utc
        )
        == []
    )
    coord_c.data = orig_c_data

    # Stored naive timestamp gets upgraded to canonical UTC-aware and saved.
    coord_b.stored_state.excluded_actuators["select.ex7_kwl"] = deadline_naive
    synced_upgrade = await async_sync_room_exclusions_to_siblings(
        coord_a, actuator_id="select.ex7_kwl", excluded=True, until_utc=deadline_utc
    )
    assert coord_b in synced_upgrade
    assert coord_b.stored_state.excluded_actuators["select.ex7_kwl"].tzinfo is UTC

    # 4) cleared_all_room removes only room keys, preserves sibling tent keys, and refreshes
    # siblings with stale cached room_manual_holds even when store had no room exclusions.
    coord_b.stored_state.excluded_actuators["fan.ex7b_exh"] = None
    coord_c.stored_state.excluded_actuators.pop("select.ex7_kwl", None)
    coord_c.data = replace(
        coord_c.data,
        room_exclusions={},
        room_manual_holds={"select.ex7_kwl": deadline_utc},
    )
    synced_clear = await async_sync_room_exclusions_to_siblings(coord_a, cleared_all_room=True)
    assert set(synced_clear) == {coord_b, coord_c}
    assert coord_b.stored_state.excluded_actuators == {"fan.ex7b_exh": None}

    # Cleared again when neither store nor cached data has room overrides -> no-op.
    coord_b.data = replace(coord_b.data, room_exclusions={}, room_manual_holds={})
    coord_c.data = replace(coord_c.data, room_exclusions={}, room_manual_holds={})
    assert await async_sync_room_exclusions_to_siblings(coord_a, cleared_all_room=True) == []

    # 5) Sibling OSError/HomeAssistantError rolls back only that sibling and still syncs others.
    with (
        caplog.at_level(logging.WARNING),
        patch.object(coord_b.store, "async_save", new=AsyncMock(side_effect=OSError("io error"))),
    ):
        synced_partial = await async_sync_room_exclusions_to_siblings(
            coord_a, actuator_id="select.ex7_kwl", excluded=True, until_utc=deadline_utc
        )
    assert synced_partial == [coord_c]
    assert "select.ex7_kwl" not in coord_b.stored_state.excluded_actuators
    assert coord_b.stored_state.excluded_actuators == {"fan.ex7b_exh": None}
    assert coord_c.stored_state.excluded_actuators["select.ex7_kwl"] == deadline_utc
    assert "Failed to mirror Lung-Room exclusion" in caplog.text

    # Non-I/O BaseException (e.g. RuntimeError) rolls back sibling store and propagates.
    with (
        patch.object(
            coord_b.store, "async_save", new=AsyncMock(side_effect=RuntimeError("unexpected"))
        ),
        pytest.raises(RuntimeError, match="unexpected"),
    ):
        await async_sync_room_exclusions_to_siblings(
            coord_a, actuator_id="select.ex7_kwl", excluded=True, until_utc=deadline_utc
        )
    assert "select.ex7_kwl" not in coord_b.stored_state.excluded_actuators

    # 6) Unloading siblings are skipped before lock, inside lock, and before post-sync refresh.
    coord_b._unloading = True
    try:
        synced_skip_pre = await async_sync_room_exclusions_to_siblings(
            coord_a, actuator_id="select.ex7_kwl", excluded=False
        )
        assert coord_b not in synced_skip_pre
        assert coord_c in synced_skip_pre
    finally:
        coord_b._unloading = False

    # Flip unloading while sibling waits on its own tick_lock.
    async with coord_b.tick_lock:
        wait_task = asyncio.create_task(
            async_sync_room_exclusions_to_siblings(
                coord_a, actuator_id="select.ex7_kwl", excluded=True, until_utc=deadline_utc
            )
        )
        await asyncio.sleep(0)
        coord_b._unloading = True
    try:
        synced_mid_lock = await wait_task
        assert coord_b not in synced_mid_lock
        assert "select.ex7_kwl" not in coord_b.stored_state.excluded_actuators
    finally:
        coord_b._unloading = False

    # Flip unloading on sibling_b during coord_a.async_refresh() so post-sync refresh skips it.
    orig_refresh_a = coord_a.async_refresh

    async def _refresh_and_unload_b() -> None:
        await orig_refresh_a()
        coord_b._unloading = True

    try:
        with (
            patch.object(coord_a, "async_refresh", side_effect=_refresh_and_unload_b),
            patch.object(coord_b, "async_refresh", new_callable=AsyncMock) as refresh_b,
        ):
            await async_set_actuator_exclusion(coord_a, "select.ex7_kwl", excluded=True)
        refresh_b.assert_not_awaited()
    finally:
        coord_b._unloading = False
