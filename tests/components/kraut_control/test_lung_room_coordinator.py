"""Unit tests for the domain-level Lung-Room arbitration coordinator."""

from __future__ import annotations

import asyncio
import logging
import math
from datetime import UTC, datetime, timedelta, timezone
from types import MappingProxyType, SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from homeassistant.components.climate import HVACMode
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import Context, Event, HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import lung_room
from custom_components.kraut_control.adapters import (
    ClimateActuatorAdapter,
    ManualOverrideTracker,
    RoomVentilationAdapter,
    StartupGraceTracker,
    SwitchActuatorAdapter,
)
from custom_components.kraut_control.coercion import safe_bool
from custom_components.kraut_control.const import (
    CONF_MAX_ROOM_RH_PCT,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_NAME,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    EVENT_KRAUT_CONTROL_COMMAND,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    GrowthPhase,
    LungRoomArbitrationResult,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    PriorityTier,
    StandbyReleasePolicy,
    VentilationRecoveryType,
)
from custom_components.kraut_control.identifiers import (
    entity_unique_id,
    subentry_device_identifier,
)
from custom_components.kraut_control.lung_room import (
    LungRoomDomainCoordinator,
    _climate_adapter_role,
    _extract_hvac_modes,
    resolve_climate_capabilities,
)

from ._helpers import get_shared_room, has_shared_room, make_growbox_entry

_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _make_lung_sub(
    *,
    subentry_id: str = "sub_lr_1",
    title: str = "Grow Room",
    data: dict[str, Any] | None = None,
) -> ConfigSubentry:
    """Create a Lung-Room ``ConfigSubentry`` with immutable mapping data."""
    payload: dict[str, Any] = {CONF_ROOM_NAME: "Grow Room"}
    if data is not None:
        payload.update(data)
    return ConfigSubentry(
        data=MappingProxyType(payload),
        subentry_id=subentry_id,
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title=title,
        unique_id=f"lung_room:{subentry_id}",
    )


def _make_coordinator(hass: HomeAssistant) -> LungRoomDomainCoordinator:
    """Build an isolated ``LungRoomDomainCoordinator`` with an expired startup grace."""
    grace = StartupGraceTracker(hass, grace_seconds=0.0)
    grace.async_start()
    return LungRoomDomainCoordinator(hass, startup_grace=grace)


def _make_demand(
    growbox_id: str,
    *,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    request_dehumidify: bool = False,
    request_cool: bool = False,
    request_heat: bool = False,
    room_mold_breach: bool = False,
    desired_ventilation_pct: float | None = None,
    ventilation_priority: PriorityTier = PriorityTier.P3_AGRONOMIC_TARGET,
    window_open: bool = False,
) -> LungRoomDemand:
    """Build a compact ``LungRoomDemand`` fixture."""
    return LungRoomDemand(
        growbox_id=growbox_id,
        operating_mode=operating_mode,
        phase=phase,
        priority=priority,
        request_dehumidify=request_dehumidify,
        request_cool=request_cool,
        request_heat=request_heat,
        room_mold_breach=room_mold_breach,
        desired_ventilation_pct=desired_ventilation_pct,
        ventilation_priority=ventilation_priority,
        window_open=window_open,
    )


def test_module_exports_and_pure_helpers() -> None:
    """Verify explicit ``__all__``, strict bool helper, mode extraction, and role mapping."""
    assert set(lung_room.__all__) == {
        "LungRoomDomainCoordinator",
        "merge_fire_shutdown_latches",
        "resolve_climate_capabilities",
    }

    assert safe_bool(True, False) is True
    assert safe_bool(False, True) is False
    assert safe_bool("false", False) is False
    assert safe_bool("true", False) is False
    assert safe_bool(1, False) is False
    assert safe_bool(0, True) is True
    assert safe_bool(None, True) is True

    assert _extract_hvac_modes("heat") == frozenset()
    assert _extract_hvac_modes(123) == frozenset()
    assert _extract_hvac_modes([" HEAT ", None, "  ", HVACMode.COOL]) == frozenset({"heat", "cool"})

    assert _climate_adapter_role(True, False) == (ActuatorRole.HEATER, False)
    assert _climate_adapter_role(False, True) == (ActuatorRole.COOLER, False)
    assert _climate_adapter_role(True, True) == (ActuatorRole.COOLER, True)
    assert _climate_adapter_role(False, False) == (ActuatorRole.COOLER, True)


def test_resolve_climate_capabilities_whitespace_case_and_registry_fallback(
    hass: HomeAssistant,
) -> None:
    """Normalize ``hvac_modes`` and entity IDs across live states and cold-boot registry."""
    # Blank entity IDs fall back to dual-mode without querying registries.
    assert resolve_climate_capabilities(hass, "") == (True, True)
    assert resolve_climate_capabilities(hass, "   ") == (True, True)

    # Live state with padded/mixed-case modes and mixed-case entity ID.
    hass.states.async_set(
        "climate.room_trv",
        HVACMode.HEAT,
        {"hvac_modes": [" off ", " HEAT ", None, "   "]},
    )
    assert resolve_climate_capabilities(hass, " Climate.Room_TRV ") == (True, False)

    # Auto-only live state defaults to dual-mode.
    hass.states.async_set("climate.auto_only", HVACMode.AUTO, {"hvac_modes": [" auto ", "off"]})
    assert resolve_climate_capabilities(hass, "climate.auto_only") == (True, True)

    # Cold-boot fallback to entity registry when live state is unavailable or blank-modes.
    ent_reg = er.async_get(hass)
    ext_entry = MockConfigEntry(domain="test_hvac", title="HVAC")
    ext_entry.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "climate",
        "test_hvac",
        "cool_only_uid",
        suggested_object_id="cold_ac",
        config_entry=ext_entry,
        capabilities={"hvac_modes": [" OFF ", " COOL "]},
    )
    hass.states.async_set("climate.cold_ac", "unavailable")
    assert resolve_climate_capabilities(hass, " CLIMATE.COLD_AC ") == (False, True)

    # Live state with only empty/None mode strings falls back to registry capabilities.
    hass.states.async_set("climate.cold_ac", HVACMode.COOL, {"hvac_modes": ["  ", None]})
    assert resolve_climate_capabilities(hass, "climate.cold_ac") == (False, True)

    # Registry entry without capabilities or with non-mapping capabilities defaults to dual-mode.
    ent_reg.async_get_or_create(
        "climate",
        "test_hvac",
        "no_caps_uid",
        suggested_object_id="no_caps_ac",
        config_entry=ext_entry,
        capabilities=None,
    )
    assert resolve_climate_capabilities(hass, "climate.no_caps_ac") == (True, True)
    assert resolve_climate_capabilities(hass, "climate.nonexistent_ac") == (True, True)


def test_parse_room_config_signature_strict_bools_entity_sanitization_and_clamping(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Enforce strict bools, case-insensitive entities, bare-str guards, and numeric clamping."""
    arbiter = _make_coordinator(hass)
    hass.states.async_set("climate.room_ac", HVACMode.COOL, {"hvac_modes": ["off", "cool"]})

    # 1) Non-bool strings ("false", "true", 1) do not coerce truthy; invalid entities warn & drop.
    sub_dirty = _make_lung_sub(
        data={
            CONF_ROOM_VENTILATION_ENTITY: "switch.bad_vent",
            CONF_ROOM_EXTRACT_FAN: "fan.orphan_extract",
            CONF_ROOM_DEHUMIDIFIER: "sensor.not_actuator",
            CONF_ROOM_HUMIDIFIER: "not_an_entity_id",
            CONF_ROOM_CLIMATE: "switch.legacy_heater",
            CONF_SHADING_COVERS: "cover.bare_string_must_not_iterate",
            CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: "false",
            CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: 18.0,
            CONF_VENTILATION_SUMMER_BYPASS: "false",
            CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
            CONF_STANDBY_BASELINE_PRESET: "eco",
            CONF_STANDBY_BASELINE_FAN_PCT: 45.0,
        }
    )
    with caplog.at_level(logging.WARNING):
        sig_dirty, targets_dirty, _, _ = arbiter._parse_room_config_signature(
            "grow_room", sub_dirty
        )
    assert sig_dirty.ventilation_id is None
    assert sig_dirty.extract_id is None
    assert sig_dirty.dehumidifier_id is None
    assert sig_dirty.humidifier_id is None
    assert sig_dirty.room_climate_id is None
    assert sig_dirty.shading_cover_ids == ()
    assert sig_dirty.odor_negative_pressure_enabled is False
    assert sig_dirty.odor_negative_pressure_offset_pct == DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    assert sig_dirty.ventilation_summer_bypass is False
    # No valid vent_id neutralizes standby baseline fields.
    assert sig_dirty.standby_preset == ""
    assert sig_dirty.standby_fan_pct is None
    assert targets_dirty.has_separate_extract_fan is False
    assert targets_dirty.odor_negative_pressure_enabled is False
    assert "Ignoring invalid room_ventilation_entity" in caplog.text
    assert "Ignoring invalid room_climate" in caplog.text

    # 2) Valid mixed-case entities, deduplicated/sorted covers, duplicate extract dropped, clamping.
    sub_mixed = _make_lung_sub(
        data={
            CONF_ROOM_VENTILATION_ENTITY: " FAN.KWL_Main ",
            CONF_ROOM_EXTRACT_FAN: "fan.kwl_main",  # duplicate of primary -> dropped
            CONF_ROOM_DEHUMIDIFIER: " SWITCH.Dehum ",
            CONF_ROOM_HUMIDIFIER: " HUMIDIFIER.Room_Hum ",
            CONF_ROOM_CLIMATE: " Climate.Room_AC ",
            CONF_SHADING_COVERS: [
                " cover.west ",
                "COVER.WEST",
                "cover.east",
                "  ",
                None,
                "bad_cover",
            ],
            CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
            CONF_VENTILATION_SUMMER_BYPASS: True,
            CONF_VENTILATION_RECOVERY_TYPE: VentilationRecoveryType.HEAT_RECOVERY.value,
            CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
            CONF_STANDBY_BASELINE_FAN_PCT: 145.0,
        }
    )
    sig_mixed, targets_mixed, clim_role, clim_dual = arbiter._parse_room_config_signature(
        "grow_room", sub_mixed
    )
    assert sig_mixed.ventilation_id == "fan.kwl_main"
    assert sig_mixed.extract_id is None
    assert sig_mixed.dehumidifier_id == "switch.dehum"
    assert sig_mixed.humidifier_id == "humidifier.room_hum"
    assert sig_mixed.room_climate_id == "climate.room_ac"
    assert sig_mixed.shading_cover_ids == ("cover.east", "cover.west")
    assert sig_mixed.odor_negative_pressure_enabled is False
    assert sig_mixed.ventilation_summer_bypass is True
    assert sig_mixed.ventilation_recovery_type is VentilationRecoveryType.HEAT_RECOVERY
    assert sig_mixed.standby_fan_pct == 100.0
    assert sig_mixed.standby_preset == ""
    assert targets_mixed.cooler_id == "climate.room_ac"
    assert targets_mixed.heater_id is None
    assert (clim_role, clim_dual) == (ActuatorRole.COOLER, False)

    # 3) Separate extract fan enables odor negative pressure with clamped offset & default preset.
    sub_odor = _make_lung_sub(
        data={
            CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_supply",
            CONF_ROOM_EXTRACT_FAN: " FAN.KWL_Extract ",
            CONF_SHADING_COVERS: None,
            CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
            CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: 99.0,
            CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
            CONF_STANDBY_BASELINE_FAN_PCT: float("nan"),
        }
    )
    sig_odor, targets_odor, _, _ = arbiter._parse_room_config_signature("grow_room", sub_odor)
    assert sig_odor.extract_id == "fan.kwl_extract"
    assert sig_odor.odor_negative_pressure_enabled is True
    assert sig_odor.odor_negative_pressure_offset_pct == MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    assert sig_odor.standby_fan_pct is None
    assert sig_odor.standby_preset == DEFAULT_STANDBY_BASELINE_PRESET
    assert targets_odor.has_separate_extract_fan is True
    assert targets_odor.odor_negative_pressure_enabled is True

    # Negative/negative-zero standby fan % clamps to +0.0 without sign bit.
    sub_neg = _make_lung_sub(
        data={
            CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_supply",
            CONF_ROOM_EXTRACT_FAN: "switch.not_a_fan",
            CONF_SHADING_COVERS: b"cover.bytes",
            CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
            CONF_STANDBY_BASELINE_FAN_PCT: -0.0,
        }
    )
    sig_neg, *_ = arbiter._parse_room_config_signature("grow_room", sub_neg)
    assert sig_neg.extract_id is None
    assert sig_neg.shading_cover_ids == ()
    assert sig_neg.standby_fan_pct == 0.0
    assert not math.copysign(1.0, sig_neg.standby_fan_pct) < 0


async def test_registration_conflict_reconciliation_and_hold_pruning(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify registration lifecycle, conflict preservation, consensus rebuild, and hold pruning."""
    arbiter = LungRoomDomainCoordinator.async_get(hass)
    assert arbiter is LungRoomDomainCoordinator.async_get(hass)
    assert arbiter.shared_room_count == 0

    hass.states.async_set("fan.kwl", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("switch.dehum_a", "off")
    hass.states.async_set("switch.dehum_b", "off")
    hass.states.async_set("cover.east", "open")
    hass.states.async_set("cover.west", "open")

    sub_a = _make_lung_sub(
        subentry_id="sub_a",
        title="   ",
        data={
            CONF_ROOM_NAME: "Cellar",
            CONF_ROOM_VENTILATION_ENTITY: "fan.kwl",
            CONF_ROOM_DEHUMIDIFIER: "switch.dehum_a",
            CONF_SHADING_COVERS: ["cover.west", "cover.east"],
        },
    )
    tracker_a = ManualOverrideTracker(hass, hold_minutes=30.0)
    room_key = arbiter.register_growbox_room("entry_a", sub_a, tracker_a)
    assert room_key == "cellar"
    assert arbiter.shared_room_count == 1
    room = get_shared_room(arbiter, room_key)
    assert room.member_subentries["entry_a"] == ("sub_a", "Lung Room")

    # Seed holds, exclusions, debouncer state, and transient ventilation snapshot.
    future = _NOW + timedelta(minutes=20)
    room.override_tracker.restore_holds({"switch.dehum_a": future}, now_utc=_NOW)
    assert arbiter.set_room_exclusion(room_key, "fan.kwl", future) is True
    assert room.ventilation_adapter is not None
    room.ventilation_adapter.capture_transient_snapshot()
    room.activity.logged_manual_holds.add("switch.dehum_a")
    room.activity.debouncer.record_logged_command(
        ActuatorCommand("switch.dehum_a", ActuatorRole.DEHUMIDIFIER, True)
    )

    # Matching sibling with different cover order & uppercase IDs reuses runtime, lock, and state.
    sub_b_match = _make_lung_sub(
        subentry_id="sub_b",
        title="Cellar Room",
        data={
            CONF_ROOM_NAME: "Cellar",
            CONF_ROOM_VENTILATION_ENTITY: " FAN.KWL ",
            CONF_ROOM_DEHUMIDIFIER: "SWITCH.DEHUM_A",
            CONF_SHADING_COVERS: ["COVER.EAST", "cover.west"],
        },
    )
    orig_lock = room.lock
    orig_vent = room.ventilation_adapter
    arbiter.register_growbox_room(
        "entry_b", sub_b_match, ManualOverrideTracker(hass, hold_minutes=45.0)
    )
    assert get_shared_room(arbiter, room_key) is room
    assert room.lock is orig_lock
    assert room.ventilation_adapter is orig_vent
    assert room.ventilation_adapter.has_transient_snapshot is True
    assert room.override_tracker.hold_minutes == 45.0
    assert "switch.dehum_a" in arbiter.active_room_holds(room_key, now_utc=_NOW)
    assert "fan.kwl" in arbiter.active_room_exclusions(room_key, now_utc=_NOW)
    assert "switch.dehum_a" in room.activity.logged_manual_holds
    assert arbiter.has_config_mismatch(room_key) is False
    assert arbiter.has_other_registered_entries(room_key, "entry_a") is True

    # Conflicting third sibling preserves active hardware config and flags mismatch.
    sub_c_conflict = _make_lung_sub(
        subentry_id="sub_c",
        title="Cellar Conflict",
        data={
            CONF_ROOM_NAME: "Cellar",
            CONF_ROOM_VENTILATION_ENTITY: "fan.kwl",
            CONF_ROOM_DEHUMIDIFIER: "switch.dehum_b",
            CONF_SHADING_COVERS: ["cover.east", "cover.west"],
        },
    )
    with caplog.at_level(logging.WARNING):
        arbiter.register_growbox_room("entry_c", sub_c_conflict, tracker_a)
    assert "conflicting subentry configurations" in caplog.text
    assert arbiter.has_config_mismatch(room_key) is True
    assert "switch.dehum_a" in arbiter.room_adapters(room_key)
    assert "switch.dehum_b" not in arbiter.room_adapters(room_key)

    # Unloading entry_a still leaves entry_b vs entry_c conflicting -> no reconciliation yet.
    await arbiter.async_unregister_growbox(room_key, "entry_a", now_utc=_NOW)
    assert arbiter.has_config_mismatch(room_key) is True
    assert "switch.dehum_a" in arbiter.room_adapters(room_key)

    # Unloading entry_b leaves only entry_c -> reconciles to switch.dehum_b and prunes dehum_a!
    await arbiter.async_unregister_growbox(room_key, "entry_b", now_utc=_NOW)
    assert arbiter.has_config_mismatch(room_key) is False
    assert "switch.dehum_b" in arbiter.room_adapters(room_key)
    assert "switch.dehum_a" not in arbiter.room_adapters(room_key)
    assert "switch.dehum_a" not in arbiter.active_room_holds(room_key, now_utc=_NOW)
    assert "switch.dehum_a" not in room.activity.logged_manual_holds
    # Kept actuator exclusion survives reconciliation.
    assert "fan.kwl" in arbiter.active_room_exclusions(room_key, now_utc=_NOW)

    # Reloading entry_c with identical config when no other members exist succeeds cleanly.
    arbiter.register_growbox_room("entry_c", sub_c_conflict, tracker_a)
    # Reconcile helper is a no-op when surviving config already matches active_config.
    arbiter._reconcile_surviving_room_config(room)

    await arbiter.async_unregister_growbox(room_key, "entry_c", now_utc=_NOW)
    assert not has_shared_room(arbiter, room_key)
    assert arbiter.shared_room_count == 0


def test_register_growbox_room_does_not_pollute_rooms_on_adapter_build_error(
    hass: HomeAssistant,
) -> None:
    """Ensure a failed adapter build during initial registration leaves ``_rooms`` clean."""
    arbiter = _make_coordinator(hass)
    sub = _make_lung_sub(data={CONF_ROOM_NAME: "Broken Room", CONF_ROOM_DEHUMIDIFIER: "switch.x"})
    with (
        patch(
            "custom_components.kraut_control.lung_room.coordinator.build_room_adapters",
            side_effect=RuntimeError("adapter init boom"),
        ),
        pytest.raises(RuntimeError, match="adapter init boom"),
    ):
        arbiter.register_growbox_room("entry_broken", sub, ManualOverrideTracker(hass))
    assert arbiter.shared_room_count == 0
    assert not has_shared_room(arbiter, "broken_room")


def test_write_shared_room_settings_mirrors_and_deduplicates_loaded_siblings(
    hass: HomeAssistant,
) -> None:
    """Persist settings on origin, mirror to siblings, skip non-loaded, and deduplicate returns."""
    arbiter = _make_coordinator(hass)

    origin_entry = make_growbox_entry(
        name="Origin Tent",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Cellar",
                "unique_id": "lr_origin",
                "data": {CONF_ROOM_NAME: "Shared Cellar", CONF_MAX_ROOM_RH_PCT: 58.0},
            }
        ],
    )
    origin_entry.add_to_hass(hass)
    origin_entry.mock_state(hass, ConfigEntryState.LOADED)

    # Loaded sibling with two matching lung-room subentries tests sibling deduplication.
    sibling_loaded = make_growbox_entry(
        name="Loaded Sibling",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Cellar",
                "unique_id": "lr_sib_1",
                "data": {CONF_ROOM_NAME: "Shared Cellar", CONF_MAX_ROOM_RH_PCT: 58.0},
            },
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Cellar Dup",
                "unique_id": "lr_sib_2",
                "data": {CONF_ROOM_NAME: "Shared Cellar", CONF_MAX_ROOM_RH_PCT: 58.0},
            },
        ],
    )
    sibling_loaded.add_to_hass(hass)
    sibling_loaded.mock_state(hass, ConfigEntryState.LOADED)
    sibling_coord = SimpleNamespace(
        entry=sibling_loaded,
        suppress_next_reload=MagicMock(),
        consume_reload_suppression=MagicMock(return_value=True),
        bump_state_revision=MagicMock(),
    )
    sibling_loaded.runtime_data = SimpleNamespace(coordinator=sibling_coord)

    # Non-loaded sibling still gets subentry data updated without arming suppression or return.
    sibling_unloaded = make_growbox_entry(
        name="Unloaded Sibling",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Cellar",
                "unique_id": "lr_unloaded",
                "data": {CONF_ROOM_NAME: "Shared Cellar", CONF_MAX_ROOM_RH_PCT: 58.0},
            }
        ],
    )
    sibling_unloaded.add_to_hass(hass)

    origin_sub = next(iter(origin_entry.subentries.values()))
    origin_coord = SimpleNamespace(
        entry=origin_entry,
        room_key=None,  # Exercises fallback to lung_room_key(lung_sub)
        suppress_next_reload=MagicMock(),
        consume_reload_suppression=MagicMock(return_value=True),
        bump_state_revision=MagicMock(),
    )

    assert arbiter.write_shared_room_settings(origin_coord, origin_sub, origin_sub.data, {}) == []  # type: ignore[arg-type]

    returned = arbiter.write_shared_room_settings(
        origin_coord,  # type: ignore[arg-type]
        origin_sub,
        {**origin_sub.data, CONF_MAX_ROOM_RH_PCT: 62.0},
        {CONF_MAX_ROOM_RH_PCT: 62.0},
    )
    assert returned == [sibling_coord]
    assert next(iter(origin_entry.subentries.values())).data[CONF_MAX_ROOM_RH_PCT] == 62.0
    for sub in sibling_loaded.subentries.values():
        assert sub.data[CONF_MAX_ROOM_RH_PCT] == 62.0
    assert next(iter(sibling_unloaded.subentries.values())).data[CONF_MAX_ROOM_RH_PCT] == 62.0


def test_none_and_unknown_room_queries_callbacks_and_exclusions(hass: HomeAssistant) -> None:
    """Exercise all safe fallback returns, callbacks, holds, and case-insensitive exclusions."""
    arbiter = _make_coordinator(hass)

    # Safe defaults for None or unknown room_key.
    for key in (None, "missing_room"):
        arbiter.clear_room_holds(key)
        arbiter.set_member_refresh_callback(key, "e1", lambda: None)
        assert arbiter.active_room_holds(key, now_utc=_NOW) == {}
        assert arbiter.room_adapters(key) == {}
        assert arbiter.active_room_exclusions(key, now_utc=_NOW) == {}
        assert arbiter.set_room_exclusion(key, "switch.dehum", None) is False
        assert arbiter.clear_room_exclusion(key, "switch.dehum") is False
        assert arbiter.has_other_registered_entries(key, "e1") is False
        assert arbiter.is_primary_room_entry(key, "e1") is True
        arbiter.restore_room_exclusions(key, {"switch.dehum": None}, now_utc=_NOW)
        assert arbiter.room_targets(key) is None
        assert arbiter.unavailable_room_actuator_ids(key) == frozenset()
        assert arbiter.unavailable_room_entities(key) == ()
        assert arbiter.failed_room_entities(key) == ()
        assert arbiter.power_fault_room_entities(key, now_utc=_NOW) == ()
        assert arbiter.has_config_mismatch(key) is False

    arbiter._notify_room_members_on_hold("missing_room")

    # Register a room with ventilation + dehumidifier.
    hass.states.async_set("fan.room_kwl", "on", {"percentage": 50, "supported_features": 1})
    hass.states.async_set("switch.room_dehum", "off")
    sub = _make_lung_sub(
        subentry_id="sub_1",
        title="Utility Room",
        data={
            CONF_ROOM_NAME: "Utility Room",
            CONF_ROOM_VENTILATION_ENTITY: "fan.room_kwl",
            CONF_ROOM_DEHUMIDIFIER: "switch.room_dehum",
        },
    )
    room_key = arbiter.register_growbox_room("e1", sub, ManualOverrideTracker(hass))
    room = get_shared_room(arbiter, room_key)

    # Refresh callbacks: register, fire via real user override state change, then clear.
    hits: list[str] = []
    arbiter.set_member_refresh_callback(room_key, "e1", lambda: hits.append("e1"))
    hass.states.async_set("switch.room_dehum", "on", context=Context(user_id="grower"))
    assert hits == ["e1"]
    assert "switch.room_dehum" in arbiter.active_room_holds(room_key, now_utc=dt_util.utcnow())
    arbiter.clear_room_holds(room_key)
    arbiter.set_member_refresh_callback(room_key, "e1", None)
    arbiter._notify_room_members_on_hold(room_key)
    assert hits == ["e1"]

    # room_targets returns resolved hardware targets for registered rooms.
    targets = arbiter.room_targets(room_key)
    assert targets is room.targets
    assert targets.ventilation_id == "fan.room_kwl"
    assert targets.dehumidifier_id == "switch.room_dehum"

    # set_room_exclusion: unknown/blank returns False; non-vent preserves snapshot; vent clears it.
    assert room.ventilation_adapter is not None
    room.ventilation_adapter.capture_transient_snapshot()
    assert room.ventilation_adapter.has_transient_snapshot is True

    assert arbiter.set_room_exclusion(room_key, "", None) is False
    assert arbiter.set_room_exclusion(room_key, "switch.unknown", None) is False
    # Naive datetime normalized to UTC and mixed-case ID resolved cleanly.
    naive_future = datetime(2026, 6, 15, 13, 0)
    assert arbiter.set_room_exclusion(room_key, " SWITCH.ROOM_DEHUM ", naive_future) is True
    assert room.ventilation_adapter.has_transient_snapshot is True
    excl = arbiter.active_room_exclusions(room_key, now_utc=_NOW)
    assert excl == {"switch.room_dehum": datetime(2026, 6, 15, 13, 0, tzinfo=UTC)}

    # Excluding ventilation entity drops transient snapshot.
    assert arbiter.set_room_exclusion(room_key, "FAN.ROOM_KWL", None) is True
    assert room.ventilation_adapter.has_transient_snapshot is False

    # clear_room_exclusion: unknown returns False, single actuator clears only that one, None clears all.
    assert arbiter.clear_room_exclusion(room_key, "switch.unknown") is False
    assert arbiter.clear_room_exclusion(room_key, " SWITCH.ROOM_DEHUM ") is True
    assert list(arbiter.active_room_exclusions(room_key, now_utc=_NOW)) == ["fan.room_kwl"]
    assert arbiter.clear_room_exclusion(room_key, None) is True
    assert arbiter.active_room_exclusions(room_key, now_utc=_NOW) == {}

    # clear_room_holds wipes both holds and exclusions.
    room.override_tracker.restore_holds(
        {"switch.room_dehum": _NOW + timedelta(minutes=10)}, now_utc=_NOW
    )
    assert arbiter.set_room_exclusion(room_key, "fan.room_kwl", None) is True
    arbiter.clear_room_holds(room_key)
    assert arbiter.active_room_holds(room_key, now_utc=_NOW) == {}
    assert arbiter.active_room_exclusions(room_key, now_utc=_NOW) == {}

    # restore_room_exclusions: foreign-only is no-op; mixed-case duplicates keep indefinite / latest.
    arbiter.restore_room_exclusions(room_key, {"switch.foreign": None}, now_utc=_NOW)
    assert arbiter.active_room_exclusions(room_key, now_utc=_NOW) == {}

    t_early = datetime(2026, 6, 15, 12, 30)  # naive
    t_late = datetime(2026, 6, 15, 14, 0, tzinfo=timezone(timedelta(hours=1)))  # 13:00 UTC
    t_latest = datetime(2026, 6, 15, 15, 0, tzinfo=UTC)
    arbiter.restore_room_exclusions(
        room_key,
        {
            "switch.room_dehum": t_early,
            "SWITCH.ROOM_DEHUM": t_latest,  # overrides earlier finite
            " Switch.Room_Dehum ": t_late,  # ignored because prev >= norm_until
            "fan.room_kwl": t_early,
            "FAN.ROOM_KWL": None,  # indefinite overrides finite
            " Fan.Room_Kwl ": t_latest,  # ignored because prev is None (indefinite)
        },
        now_utc=datetime(2026, 6, 15, 12, 0),  # naive now_utc
    )
    restored = arbiter.active_room_exclusions(room_key, now_utc=_NOW)
    assert restored == {
        "switch.room_dehum": t_latest,
        "fan.room_kwl": None,
    }


def test_primary_room_entry_and_display_name_resolution(hass: HomeAssistant) -> None:
    """Prefer active-control members for repair ownership and resolve display names safely."""
    arbiter = _make_coordinator(hass)
    sub_a = _make_lung_sub(subentry_id="sub_a", title="Tent A Room")
    sub_b = _make_lung_sub(subentry_id="sub_b", title="Tent B Room")
    room_key = arbiter.register_growbox_room("e_a", sub_a, ManualOverrideTracker(hass))
    arbiter.register_growbox_room("e_b", sub_b, ManualOverrideTracker(hass))
    room = get_shared_room(arbiter, room_key)

    # No active demands yet -> first registered member owns repairs.
    assert arbiter.is_primary_room_entry(room_key, "e_a") is True
    assert arbiter.is_primary_room_entry(room_key, "e_b") is False

    # Standby on e_a + Autopilot on e_b -> e_b owns repairs.
    room.demands["e_a"] = _make_demand("e_a", operating_mode=OperatingMode.STANDBY)
    room.demands["e_b"] = _make_demand("e_b", operating_mode=OperatingMode.AUTOPILOT)
    assert arbiter.is_primary_room_entry(room_key, "e_a") is False
    assert arbiter.is_primary_room_entry(room_key, "e_b") is True

    # Display name fallback: explicit primary -> first member -> None when empty.
    assert arbiter._room_display_name(room, "e_b") == "Tent B Room"
    assert arbiter._room_display_name(room, "unknown") == "Tent A Room"
    assert arbiter._room_display_name(room, None) == "Tent A Room"
    room.member_subentries.clear()
    assert arbiter._room_display_name(room, None) is None
    assert arbiter.is_primary_room_entry(room_key, "e_a") is True


async def test_climate_capability_sync_and_diagnostic_entity_queries(
    hass: HomeAssistant,
) -> None:
    """Verify cold-boot climate capability sync and unavailable/failed/power-fault queries."""
    arbiter = _make_coordinator(hass)
    hass.states.async_set("climate.room_hvac", "unavailable")
    hass.states.async_set("fan.kwl_sup", "unavailable")
    hass.states.async_set("fan.kwl_ext", "on", {"percentage": 30, "supported_features": 1})

    # Register smart-plug power sensor for switch.room_dehum so power-fault detection runs.
    hw_entry = MockConfigEntry(domain="test_plug", title="Plug")
    hw_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev = dev_reg.async_get_or_create(
        config_entry_id=hw_entry.entry_id,
        identifiers={("test_plug", "dehum_plug")},
        name="Dehum Plug",
    )
    ent_reg.async_get_or_create(
        "switch", "test_plug", "dehum_sw", suggested_object_id="room_dehum", device_id=dev.id
    )
    ent_reg.async_get_or_create(
        "sensor",
        "test_plug",
        "dehum_w",
        suggested_object_id="room_dehum_power",
        device_id=dev.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    hass.states.async_set("switch.room_dehum", "on")
    hass.states.async_set("sensor.room_dehum_power", "0.0", {"unit_of_measurement": "W"})

    sub = _make_lung_sub(
        data={
            CONF_ROOM_NAME: "Diag Room",
            CONF_ROOM_CLIMATE: "climate.room_hvac",
            CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_sup",
            CONF_ROOM_EXTRACT_FAN: "fan.kwl_ext",
            CONF_ROOM_DEHUMIDIFIER: "switch.room_dehum",
        }
    )
    room_key = arbiter.register_growbox_room("e1", sub, ManualOverrideTracker(hass))
    room = get_shared_room(arbiter, room_key)

    # Unavailable entities & logical actuator IDs.
    assert arbiter.unavailable_room_actuator_ids(room_key) == frozenset(
        {"climate.room_hvac", "fan.kwl_sup"}
    )
    assert set(arbiter.unavailable_room_entities(room_key)) == {
        "climate.room_hvac",
        "fan.kwl_sup",
    }

    # Failed room entities reflect adapter.last_dispatch_failed without duplicates.
    assert arbiter.failed_room_entities(room_key) == ()
    room.adapters["switch.room_dehum"]._last_dispatch_failed = True
    room.adapters["fan.kwl_sup"]._last_dispatch_failed = True
    assert arbiter.failed_room_entities(room_key) == (
        "fan.kwl_sup",
        "fan.kwl_ext",
        "switch.room_dehum",
    )

    # Climate capability sync: unavailable (True, True) -> live heat-only (True, False).
    clim_adapter = room.adapters["climate.room_hvac"]
    assert isinstance(clim_adapter, ClimateActuatorAdapter)
    assert clim_adapter.is_dual_mode is True
    hass.states.async_set("climate.room_hvac", HVACMode.OFF, {"hvac_modes": ["off", "heat"]})
    arbiter._sync_room_climate_capabilities(room)
    assert room.targets.heater_id == "climate.room_hvac"
    assert room.targets.cooler_id is None
    assert clim_adapter.role is ActuatorRole.HEATER
    assert clim_adapter.is_dual_mode is False
    # Second sync with unchanged capabilities is a no-op.
    arbiter._sync_room_climate_capabilities(room)

    # Sync remains safe even if the adapter map entry is replaced by a non-climate stub.
    room.adapters["climate.room_hvac"] = SwitchActuatorAdapter(
        hass,
        entity_id="switch.room_dehum",
        actuator_id="climate.room_hvac",
        role=ActuatorRole.HEATER,
    )
    hass.states.async_set("climate.room_hvac", HVACMode.OFF, {"hvac_modes": ["off", "cool"]})
    arbiter._sync_room_climate_capabilities(room)
    assert room.targets.heater_id is None
    assert room.targets.cooler_id == "climate.room_hvac"

    # Power-fault checks: None / standby / window-open return empty; active settled zero-W faults.
    assert arbiter.power_fault_room_entities(room_key, now_utc=_NOW) == ()
    room.last_result = LungRoomArbitrationResult(
        all_standby=True,
        winning_growbox_id=None,
        winning_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
    )
    assert arbiter.power_fault_room_entities(room_key, now_utc=_NOW) == ()
    room.last_result = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="e1",
        winning_priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        effective_max_room_rh_pct=60.0,
        window_open_paused=True,
        transient_ventilation_throttled=False,
        commands=(),
    )
    assert arbiter.power_fault_room_entities(room_key, now_utc=_NOW) == ()

    # Active dehumidification command with 0 W reading past settle window (naive now_utc).
    room.last_result = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="e1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(ActuatorCommand("switch.room_dehum", ActuatorRole.DEHUMIDIFIER, True),),
        status=LungRoomStatus.DEHUMIDIFYING,
    )
    far_future_naive = (datetime.now(UTC) + timedelta(hours=1)).replace(tzinfo=None)
    assert arbiter.power_fault_room_entities(room_key, now_utc=far_future_naive) == (
        "switch.room_dehum",
    )


async def test_standby_retries_after_boot_service_not_found_and_handles_release_policies(
    hass: HomeAssistant,
) -> None:
    """Retry standby after boot ``ServiceNotFound`` or unavailable select, without looping no-ops."""
    arbiter = _make_coordinator(hass)
    cmd_events: list[Event[dict[str, Any]]] = []
    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_COMMAND, cmd_events.append)
    try:
        # 1) APPLY_BASELINE_PRESET: service not yet registered -> ServiceNotFound -> retries!
        hass.states.async_set(
            "select.boot_kwl",
            "high",
            {"options": ["inactive", "low", "medium", "high"]},
        )
        sub_base = _make_lung_sub(
            data={
                CONF_ROOM_NAME: "Boot Room",
                CONF_ROOM_VENTILATION_ENTITY: "select.boot_kwl",
                CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
                CONF_STANDBY_BASELINE_PRESET: "low",
            }
        )
        rk_base = arbiter.register_growbox_room("e1", sub_base, ManualOverrideTracker(hass))
        room_base = get_shared_room(arbiter, rk_base)
        room_base.was_standby = False
        assert room_base.ventilation_adapter is not None

        # select.select_option is NOT registered yet -> raises ServiceNotFound inside adapter.
        await arbiter._async_apply_room_standby(room_base, now_utc=_NOW)
        assert room_base.ventilation_adapter.last_dispatch_failed is False
        assert room_base.was_standby is False  # Re-armed for retry!

        # Cold-boot unavailable select (prepare_standby -> None) also re-arms retry.
        hass.states.async_set("select.boot_kwl", "unavailable")
        await arbiter._async_apply_room_standby(room_base, now_utc=_NOW)
        assert room_base.was_standby is False

        # Service and entity come online -> retry succeeds and latches was_standby=True.
        select_calls: list[dict[str, Any]] = []

        async def _select_opt(call: ServiceCall) -> None:
            select_calls.append(dict(call.data))

        hass.services.async_register("select", "select_option", _select_opt)
        hass.states.async_set(
            "select.boot_kwl",
            "high",
            {"options": ["inactive", "low", "medium", "high"]},
        )
        cmd_events.clear()
        await arbiter._async_apply_room_standby(room_base, now_utc=_NOW)
        await hass.async_block_till_done()
        assert room_base.was_standby is True
        assert select_calls == [{"entity_id": "select.boot_kwl", "option": "low"}]
        assert any(e.data.get("reason_key") == "standby_baseline" for e in cmd_events)

        # Repeated standby tick when already was_standby=True is an immediate no-op.
        select_calls.clear()
        await arbiter._async_apply_room_standby(room_base, now_utc=_NOW)
        assert select_calls == []

        # 2) RELEASE_ONLY: no snapshot -> stays was_standby=True even if last_dispatch_failed=True.
        hass.states.async_set("fan.rel_kwl", "on", {"percentage": 35, "supported_features": 1})
        sub_rel = _make_lung_sub(
            subentry_id="sub_rel",
            data={
                CONF_ROOM_NAME: "Release Room",
                CONF_ROOM_VENTILATION_ENTITY: "fan.rel_kwl",
                CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.RELEASE_ONLY.value,
            },
        )
        rk_rel = arbiter.register_growbox_room("e2", sub_rel, ManualOverrideTracker(hass))
        room_rel = get_shared_room(arbiter, rk_rel)
        assert room_rel.ventilation_adapter is not None
        room_rel.ventilation_adapter._last_dispatch_failed = True
        room_rel.was_standby = False
        await arbiter._async_apply_room_standby(room_rel, now_utc=_NOW)
        assert room_rel.was_standby is True

        # RELEASE_ONLY with transient snapshot + ServiceNotFound retries and restores once ready.
        room_rel.ventilation_adapter.capture_transient_snapshot()
        room_rel.was_standby = False
        await arbiter._async_apply_room_standby(room_rel, now_utc=_NOW)
        assert room_rel.ventilation_adapter.has_transient_snapshot is True
        assert room_rel.was_standby is False

        fan_calls: list[tuple[str, dict[str, Any]]] = []

        async def _fan_srv(call: ServiceCall) -> None:
            fan_calls.append((call.service, dict(call.data)))

        hass.services.async_register("fan", "turn_on", _fan_srv)
        hass.services.async_register("fan", "set_percentage", _fan_srv)
        cmd_events.clear()
        await arbiter._async_apply_room_standby(room_rel, now_utc=_NOW)
        await hass.async_block_till_done()
        assert room_rel.was_standby is True
        assert room_rel.ventilation_adapter.has_transient_snapshot is False
        assert any(s == "set_percentage" and d["percentage"] == 35 for s, d in fan_calls)
        assert any(e.data.get("reason_key") == "restore_transient_snapshot" for e in cmd_events)

        # 3) Standby while ventilation is on hold clears snapshot and skips dispatch.
        room_rel.ventilation_adapter.capture_transient_snapshot()
        room_rel.override_tracker.restore_holds(
            {"fan.rel_kwl": _NOW + timedelta(minutes=15)}, now_utc=_NOW
        )
        room_rel.was_standby = False
        fan_calls.clear()
        await arbiter._async_apply_room_standby(room_rel, now_utc=_NOW)
        assert room_rel.was_standby is True
        assert room_rel.ventilation_adapter.has_transient_snapshot is False
        assert fan_calls == []

        # 4) Standby without any ventilation adapter returns cleanly.
        sub_novent = _make_lung_sub(
            subentry_id="sub_nv",
            data={CONF_ROOM_NAME: "No Vent Room", CONF_ROOM_DEHUMIDIFIER: "switch.nv_dehum"},
        )
        rk_nv = arbiter.register_growbox_room("e3", sub_novent, ManualOverrideTracker(hass))
        room_nv = get_shared_room(arbiter, rk_nv)
        room_nv.was_standby = False
        await arbiter._async_apply_room_standby(room_nv, now_utc=_NOW)
        assert room_nv.was_standby is True
    finally:
        unsub()


async def test_ventilation_transient_snapshot_emergency_preemption_and_restore_retry(
    hass: HomeAssistant,
) -> None:
    """Verify transient snapshot capture, P1 preemption, hold discard, and restore retry."""
    arbiter = _make_coordinator(hass)
    hass.states.async_set(
        "select.kwl_snap",
        "low",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    sub = _make_lung_sub(
        data={
            CONF_ROOM_NAME: "Snap Room",
            CONF_ROOM_VENTILATION_ENTITY: "select.kwl_snap",
        }
    )
    rk = arbiter.register_growbox_room("e1", sub, ManualOverrideTracker(hass))
    room = get_shared_room(arbiter, rk)
    assert isinstance(room.ventilation_adapter, RoomVentilationAdapter)

    p3_boost = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="e1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "select.kwl_snap",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=80.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_ventilation_boost",
            ),
        ),
    )
    p1_boost = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="e1",
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "select.kwl_snap",
                ActuatorRole.ROOM_VENTILATION,
                True,
                level_pct=100.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="arbiter_room_ventilation_boost",
            ),
        ),
    )
    idle_res = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="e1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
    )

    # 1) Excluded ventilation: neither P3 nor P1 captures a snapshot.
    assert arbiter.set_room_exclusion(rk, "select.kwl_snap", None) is True
    await arbiter._async_sync_ventilation_transient_snapshot(room, p1_boost, now_utc=_NOW)
    assert room.ventilation_adapter.has_transient_snapshot is False
    assert arbiter.clear_room_exclusion(rk, "select.kwl_snap") is True

    # 2) Manual hold blocks P3 capture, while P1 emergency preempts and captures snapshot first.
    room.override_tracker.restore_holds(
        {"select.kwl_snap": _NOW + timedelta(minutes=20)}, now_utc=_NOW
    )
    await arbiter._async_sync_ventilation_transient_snapshot(room, p3_boost, now_utc=_NOW)
    assert room.ventilation_adapter.has_transient_snapshot is False
    await arbiter._async_sync_ventilation_transient_snapshot(room, p1_boost, now_utc=_NOW)
    assert room.ventilation_adapter.has_transient_snapshot is True

    # 3) While still held and boost ends (idle_res): discard snapshot to preserve manual setting.
    await arbiter._async_sync_ventilation_transient_snapshot(room, idle_res, now_utc=_NOW)
    assert room.ventilation_adapter.has_transient_snapshot is False

    # Idle without snapshot is a no-op.
    await arbiter._async_sync_ventilation_transient_snapshot(room, idle_res, now_utc=_NOW)
    assert room.ventilation_adapter.has_transient_snapshot is False

    # 4) Clear hold, capture on P3 boost, then restore fails (ServiceNotFound) -> debouncer kept.
    room.override_tracker.clear_hold("select.kwl_snap")
    await arbiter._async_sync_ventilation_transient_snapshot(room, p3_boost, now_utc=_NOW)
    assert room.ventilation_adapter.has_transient_snapshot is True
    room.activity.debouncer.record_logged_command(p3_boost.commands[0])
    assert room.activity.debouncer.will_log_command(p3_boost.commands[0]) is False

    # select.select_option not registered -> restore returns False -> debouncer & snapshot kept.
    await arbiter._async_sync_ventilation_transient_snapshot(room, idle_res, now_utc=_NOW)
    assert room.ventilation_adapter.has_transient_snapshot is True
    assert room.activity.debouncer.will_log_command(p3_boost.commands[0]) is False

    # Register select.select_option -> restore succeeds and forgets debouncer state.
    restored_opts: list[str] = []

    async def _select_opt(call: ServiceCall) -> None:
        restored_opts.append(str(call.data["option"]))

    hass.services.async_register("select", "select_option", _select_opt)
    await arbiter._async_sync_ventilation_transient_snapshot(room, idle_res, now_utc=_NOW)
    assert restored_opts == ["low"]
    assert room.ventilation_adapter.has_transient_snapshot is False
    assert room.activity.debouncer.will_log_command(p3_boost.commands[0]) is True

    # 5) Room without ventilation adapter returns early.
    sub_nv = _make_lung_sub(subentry_id="sub_nv2", data={CONF_ROOM_NAME: "No Vent 2"})
    rk_nv = arbiter.register_growbox_room("e2", sub_nv, ManualOverrideTracker(hass))
    await arbiter._async_sync_ventilation_transient_snapshot(
        get_shared_room(arbiter, rk_nv), idle_res, now_utc=_NOW
    )


async def test_dispatch_order_missing_adapter_standby_hold_pruning_and_manual_hold_logging(
    hass: HomeAssistant,
) -> None:
    """Verify P1-before-P3 dispatch, missing adapter skip, hold pruning across standby, and logging."""
    arbiter = _make_coordinator(hass)
    call_order: list[str] = []

    async def _sw_srv(call: ServiceCall) -> None:
        call_order.append(f"{call.service}:{call.data['entity_id']}")

    hass.services.async_register("switch", "turn_on", _sw_srv)
    hass.services.async_register("switch", "turn_off", _sw_srv)
    hass.states.async_set("switch.p1_dehum", "off")
    hass.states.async_set("switch.p3_hum", "off")

    entry = MockConfigEntry(domain=DOMAIN, title="Tent 1")
    entry.add_to_hass(hass)
    sub = _make_lung_sub(
        subentry_id="sub_log",
        title="Log Room",
        data={
            CONF_ROOM_NAME: "Log Room",
            CONF_ROOM_DEHUMIDIFIER: "switch.p1_dehum",
            CONF_ROOM_HUMIDIFIER: "switch.p3_hum",
        },
    )
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={subentry_device_identifier(entry.entry_id, sub.subentry_id)},
        name="Log Room",
    )
    ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "lung_room_status", subentry_id=sub.subentry_id),
        config_entry=entry,
        device_id=dev.id,
        suggested_object_id="log_room_status",
    )

    rk = arbiter.register_growbox_room(entry.entry_id, sub, ManualOverrideTracker(hass))
    room = get_shared_room(arbiter, rk)

    # Dispatch P1 before P3 and skip an unknown actuator_id cleanly.
    mixed_res = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id=entry.entry_id,
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "switch.ghost_missing",
                ActuatorRole.COOLER,
                True,
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            ),
            ActuatorCommand(
                "switch.p3_hum",
                ActuatorRole.HUMIDIFIER,
                True,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
            ),
            ActuatorCommand(
                "switch.p1_dehum",
                ActuatorRole.DEHUMIDIFIER,
                True,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            ),
        ),
    )
    await arbiter._async_dispatch_room_commands(
        room,
        mixed_res,
        primary_entry_id=entry.entry_id,
        now_utc=_NOW,
    )
    assert call_order == ["turn_on:switch.p1_dehum", "turn_on:switch.p3_hum"]

    # Manual hold logging with valid primary_entry_id vs missing/None primary_entry_id.
    activities: list[Event[dict[str, Any]]] = []
    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, activities.append)
    try:
        hold_end = _NOW + timedelta(minutes=25)
        room.override_tracker.restore_holds({"switch.p1_dehum": hold_end}, now_utc=_NOW)
        arbiter._log_new_room_manual_holds(room, primary_entry_id=None, now_utc=_NOW)
        await hass.async_block_till_done()
        assert activities == []
        assert "switch.p1_dehum" in room.activity.logged_manual_holds

        # Reset logged holds and test missing entry_id in member_subentries (no KeyError).
        room.activity.logged_manual_holds.clear()
        arbiter._log_new_room_manual_holds(room, primary_entry_id="unregistered", now_utc=_NOW)
        await hass.async_block_till_done()
        assert activities == []

        # Valid primary_entry_id announces rising-edge manual_hold event with device/entity.
        room.activity.logged_manual_holds.clear()
        arbiter._log_new_room_manual_holds(room, primary_entry_id=entry.entry_id, now_utc=_NOW)
        await hass.async_block_till_done()
        hold_events = [e for e in activities if e.data.get("kind") == "manual_hold"]
        assert len(hold_events) == 1
        assert hold_events[0].data["target_entity_id"] == "switch.p1_dehum"
        assert hold_events[0].data["entity_id"] == "sensor.log_room_status"

        # Hold expires during standby -> standby prunes logged_manual_holds & pending_hold_release_log
        # so a fresh hold after resuming still logs a new manual_hold event!
        room.activity.pending_hold_release_log.add("switch.p1_dehum")
        after_expiry = _NOW + timedelta(minutes=30)
        res_standby = await arbiter.async_update_demand(
            rk,
            entry.entry_id,
            _make_demand(entry.entry_id, operating_mode=OperatingMode.STANDBY),
            now_utc=after_expiry,
        )
        assert res_standby is not None and res_standby.all_standby is True
        assert room.activity.logged_manual_holds == set()
        assert room.activity.pending_hold_release_log == set()

        # New hold latched and active tick resumes -> logs fresh manual_hold event!
        activities.clear()
        fresh_end = after_expiry + timedelta(minutes=25)
        room.override_tracker.restore_holds({"switch.p1_dehum": fresh_end}, now_utc=after_expiry)
        await arbiter.async_update_demand(
            rk,
            entry.entry_id,
            _make_demand(entry.entry_id, request_dehumidify=True),
            now_utc=after_expiry,
        )
        await hass.async_block_till_done()
        fresh_events = [e for e in activities if e.data.get("kind") == "manual_hold"]
        assert len(fresh_events) == 1
    finally:
        unsub()


async def test_async_locking_identity_revalidation_and_cancellation_cleanup(
    hass: HomeAssistant,
) -> None:
    """Verify lock revalidation on concurrent room recreation, stranger detach, and cancel cleanup."""
    arbiter = _make_coordinator(hass)

    # Unknown room / None room_key early returns.
    assert await arbiter.async_update_demand("missing", "e1", None, now_utc=_NOW) is None
    await arbiter.async_unregister_growbox(None, "e1", now_utc=_NOW)
    await arbiter.async_unregister_growbox("missing", "e1", now_utc=_NOW)

    # Setup room with slow ventilation standby so we can test lock contention and cancellation.
    standby_started = asyncio.Event()
    allow_finish = asyncio.Event()

    async def _slow_fan(_call: ServiceCall) -> None:
        standby_started.set()
        await allow_finish.wait()

    hass.services.async_register("fan", "turn_on", _slow_fan)
    hass.services.async_register("fan", "set_percentage", _slow_fan)
    hass.states.async_set("fan.conc_kwl", "on", {"percentage": 45, "supported_features": 1})

    sub = _make_lung_sub(
        data={
            CONF_ROOM_NAME: "Lock Room",
            CONF_ROOM_VENTILATION_ENTITY: "fan.conc_kwl",
            CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
            CONF_STANDBY_BASELINE_FAN_PCT: 25.0,
        }
    )
    rk = arbiter.register_growbox_room("box_1", sub, ManualOverrideTracker(hass))
    room_v1 = get_shared_room(arbiter, rk)

    # Unregistering a non-member does not touch box_1's active room or dispatch commands.
    await arbiter.async_unregister_growbox(rk, "stranger", now_utc=_NOW)
    assert has_shared_room(arbiter, rk)
    assert room_v1.registered_entries == {"box_1"}

    # Activate box_1 so standby triggers on unregister (and test naive now_utc).
    res_active = await arbiter.async_update_demand(
        rk,
        "box_1",
        _make_demand("box_1", request_dehumidify=True),
        now_utc=datetime(2026, 6, 15, 12, 0),
    )
    assert res_active is not None and res_active.all_standby is False

    # 1) Lock revalidation: queue update + unregister on stale_room.lock, then replace the room.
    allow_finish.set()
    waiter_update: asyncio.Task[LungRoomArbitrationResult | None]
    waiter_unreg: asyncio.Task[None]
    async with room_v1.lock:
        waiter_update = hass.async_create_task(
            arbiter.async_update_demand(
                rk,
                "fresh_box",
                _make_demand("fresh_box", request_dehumidify=True),
                now_utc=_NOW,
            )
        )
        waiter_unreg = hass.async_create_task(
            arbiter.async_unregister_growbox(rk, "fresh_box", now_utc=_NOW)
        )
        # Yield twice so both waiters enter ``async with room_v1.lock:`` before swap.
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        room_v1.override_tracker.async_stop()
        arbiter._rooms.pop(rk)
        arbiter.register_growbox_room("fresh_box", sub, ManualOverrideTracker(hass))
        fresh_room = get_shared_room(arbiter, rk)
        assert fresh_room is not room_v1

    update_res = await waiter_update
    await waiter_unreg
    assert update_res is not None
    assert not has_shared_room(arbiter, rk)

    # 2) Cancellation during standby teardown STILL stops override_tracker and removes room!
    standby_started.clear()
    allow_finish.clear()
    rk = arbiter.register_growbox_room("cancel_box", sub, ManualOverrideTracker(hass))
    cancel_room = get_shared_room(arbiter, rk)
    await arbiter.async_update_demand(
        rk,
        "cancel_box",
        _make_demand("cancel_box", request_dehumidify=True),
        now_utc=_NOW,
    )
    cancel_task = hass.async_create_task(
        arbiter.async_unregister_growbox(rk, "cancel_box", now_utc=_NOW)
    )
    await standby_started.wait()
    cancel_task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await cancel_task
    assert not has_shared_room(arbiter, rk)
    assert cancel_room.override_tracker._unsub_state is None


async def test_standby_homeassistant_error_rearms_retry(hass: HomeAssistant) -> None:
    """Verify HomeAssistantError during standby re-arms retry and succeeds after recovery."""
    arbiter = _make_coordinator(hass)
    fail_flag = {"fail": True}
    calls: list[str] = []

    async def _flaky_select(call: ServiceCall) -> None:
        if fail_flag["fail"]:
            raise HomeAssistantError("temporary bus error")
        calls.append(str(call.data["option"]))

    hass.services.async_register("select", "select_option", _flaky_select)
    hass.states.async_set("select.flaky_kwl", "high", {"options": ["inactive", "low", "high"]})

    sub = _make_lung_sub(
        data={
            CONF_ROOM_NAME: "Flaky Room",
            CONF_ROOM_VENTILATION_ENTITY: "select.flaky_kwl",
            CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value,
            CONF_STANDBY_BASELINE_PRESET: "low",
        }
    )
    rk = arbiter.register_growbox_room("e1", sub, ManualOverrideTracker(hass))
    room = get_shared_room(arbiter, rk)
    room.was_standby = False

    await arbiter._async_apply_room_standby(room, now_utc=_NOW)
    assert room.was_standby is False
    assert room.ventilation_adapter is not None
    assert room.ventilation_adapter.last_dispatch_failed is True

    fail_flag["fail"] = False
    await arbiter._async_apply_room_standby(room, now_utc=_NOW)
    assert room.was_standby is True
    assert room.ventilation_adapter.last_dispatch_failed is False
    assert calls == ["low"]


async def test_p1_mold_breach_overrides_room_manual_holds_via_update_demand(
    hass: HomeAssistant,
) -> None:
    """Verify P1 mold breach captures KWL snapshot, dispatches, and clears soft manual holds."""
    arbiter = _make_coordinator(hass)
    dispatched: list[tuple[str, str, dict[str, Any]]] = []

    async def _record(call: ServiceCall) -> None:
        dispatched.append((call.domain, call.service, dict(call.data)))

    hass.services.async_register("switch", "turn_on", _record)
    hass.services.async_register("switch", "turn_off", _record)
    hass.services.async_register("select", "select_option", _record)
    hass.states.async_set("switch.emg_dehum", "off")
    hass.states.async_set(
        "select.emg_kwl",
        "low",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )

    sub = _make_lung_sub(
        data={
            CONF_ROOM_NAME: "Emergency Room",
            CONF_ROOM_DEHUMIDIFIER: "switch.emg_dehum",
            CONF_ROOM_VENTILATION_ENTITY: "select.emg_kwl",
        }
    )
    rk = arbiter.register_growbox_room("e1", sub, ManualOverrideTracker(hass))
    room = get_shared_room(arbiter, rk)
    assert room.ventilation_adapter is not None

    hold_until = _NOW + timedelta(minutes=30)
    room.override_tracker.restore_holds(
        {"switch.emg_dehum": hold_until, "select.emg_kwl": hold_until},
        now_utc=_NOW,
    )

    # P3 demand is blocked by manual holds and captures no transient KWL snapshot.
    await arbiter.async_update_demand(
        rk,
        "e1",
        _make_demand("e1", request_dehumidify=True, desired_ventilation_pct=75.0),
        now_utc=_NOW,
    )
    assert dispatched == []
    assert room.ventilation_adapter.has_transient_snapshot is False
    assert set(arbiter.active_room_holds(rk, now_utc=_NOW)) == {
        "switch.emg_dehum",
        "select.emg_kwl",
    }

    # P1 mold breach preempts both soft holds, captures KWL snapshot first, and clears holds.
    await arbiter.async_update_demand(
        rk,
        "e1",
        _make_demand(
            "e1",
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            request_dehumidify=True,
            room_mold_breach=True,
            desired_ventilation_pct=100.0,
            ventilation_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        now_utc=_NOW + timedelta(seconds=60),
    )
    assert room.ventilation_adapter.has_transient_snapshot is True
    assert any(d == "switch" and s == "turn_on" for d, s, _ in dispatched)
    assert any(d == "select" and s == "select_option" for d, s, _ in dispatched)
    assert arbiter.active_room_holds(rk, now_utc=_NOW + timedelta(seconds=60)) == {}
    assert room.activity.logged_manual_holds == set()
