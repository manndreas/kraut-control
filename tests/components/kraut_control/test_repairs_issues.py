"""Unit tests for Home Assistant Repair issue synchronization and cleanup."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, time
from types import MappingProxyType
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import CONF_NAME, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_DEVICE_BINDINGS,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    DEFAULT_NAME,
    DOMAIN,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import SafetyEvent
from custom_components.kraut_control.repairs import issues as issues_mod
from custom_components.kraut_control.repairs.issues import (
    CONF_REMOVE_ENTITY,
    CONF_REPLACEMENT_ENTITY,
    ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
    ISSUE_EMPTY_TANK_PREFIX,
    ISSUE_IRRIGATION_LOCKOUT_PREFIX,
    ISSUE_MISSING_ENTITY_PREFIX,
    ISSUE_UIS_CONFLICT_PREFIX,
    delete_entry_repair_issues,
    sync_coordinator_repairs,
)

_NOW_UTC = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


@dataclass(slots=True)
class _StubAdapter:
    role: ActuatorRole = ActuatorRole.EXHAUST_FAN
    mode_entity_id: str | None = None
    mode_conflict: bool = False

    def has_controller_mode_conflict(self) -> bool:
        return self.mode_conflict


@dataclass(slots=True)
class _StubCoordinator:
    hass: HomeAssistant
    entry: ConfigEntry[object]
    adapters: dict[str, _StubAdapter] = field(default_factory=dict)
    is_unloading: bool = False
    is_primary_room_entry: bool = True


def _make_subentry(
    subentry_id: str,
    subentry_type: str,
    data: Mapping[str, object],
    *,
    title: str = "Subentry",
) -> ConfigSubentry:
    return ConfigSubentry(
        data=MappingProxyType(dict(data)),
        subentry_type=subentry_type,
        title=title,
        unique_id=f"{subentry_type}:{subentry_id}",
        subentry_id=subentry_id,
    )


def _make_entry(
    *,
    entry_id: str = "entry_main",
    title: str = "Main Tent",
    data: Mapping[str, object] | None = None,
    options: Mapping[str, object] | None = None,
    subentries: tuple[ConfigSubentry, ...] = (),
) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id=entry_id,
        title=title,
        data=dict(data or {}),
        options=dict(options or {}),
    )
    if subentries:
        entry.subentries = MappingProxyType({sub.subentry_id: sub for sub in subentries})
    return entry


def _make_snapshot() -> TickSnapshot:
    return TickSnapshot(
        now_utc=_NOW_UTC,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=resolve_effective_targets(GrowthPhase.EARLY_VEG, genetics=GeneticsType.PHOTOPERIOD),
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=24.0,
            relative_humidity_pct=55.0,
        ),
    )


def _make_result(
    *,
    status: ControllerStatus = ControllerStatus.OPTIMAL,
    safety_events: tuple[SafetyEvent, ...] = (),
) -> TickResult:
    return TickResult(
        status=status,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=safety_events,
        next_wakeup_utc=_NOW_UTC,
        counters=PersistentCounters(),
    )


def _make_zone_runtime(
    zone_id: str,
    *,
    name: str,
    locked_status: IrrigationZoneStatus | None = None,
) -> IrrigationZoneRuntime:
    status = locked_status if locked_status is not None else IrrigationZoneStatus.IDLE
    return IrrigationZoneRuntime(
        config=IrrigationZoneConfig(
            zone_id=zone_id,
            name=name,
            actuator_id=f"valve.{zone_id or 'fallback'}",
        ),
        telemetry=IrrigationZoneTelemetry(),
        result=IrrigationZoneResult(
            zone_id=zone_id,
            status=status,
            command=ActuatorCommand(
                actuator_id=f"valve.{zone_id or 'fallback'}",
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                level_pct=0.0,
                priority=(
                    PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
                    if locked_status is not None
                    else PriorityTier.P3_AGRONOMIC_TARGET
                ),
                reason_key=status.value,
            ),
            state=IrrigationZonePersistentState(locked_status=locked_status),
            target_vwc_band=RangeBand(low=35.0, high=55.0),
        ),
    )


def _make_data(
    *,
    status: ControllerStatus = ControllerStatus.OPTIMAL,
    safety_events: tuple[SafetyEvent, ...] = (),
    irrigation_zones: dict[str, IrrigationZoneRuntime] | None = None,
    in_startup_grace: bool = False,
    room_power_fault_entities: tuple[str, ...] = (),
) -> GrowboxCoordinatorData:
    return GrowboxCoordinatorData(
        snapshot=_make_snapshot(),
        result=_make_result(status=status, safety_events=safety_events),
        room_arbitration=None,
        irrigation_zones=irrigation_zones if irrigation_zones is not None else {},
        sensor_degraded=False,
        in_startup_grace=in_startup_grace,
        room_power_fault_entities=room_power_fault_entities,
    )


def _create_raw_issue(
    hass: HomeAssistant,
    *,
    domain: str = DOMAIN,
    issue_id: str,
    data: dict[str, str | int | float | None] | None = None,
) -> None:
    ir.async_create_issue(
        hass,
        domain,
        issue_id,
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        translation_placeholders={"growbox": "Tent", "appliance": "Humidifier"},
        data=data,
    )


def test_public_exports_and_constant_values() -> None:
    """Export surface stays sorted and preserves exact repair issue prefixes and config keys."""
    assert tuple(issues_mod.__all__) == tuple(sorted(issues_mod.__all__))
    assert set(issues_mod.__all__) == {
        "CONF_REMOVE_ENTITY",
        "CONF_REPLACEMENT_ENTITY",
        "ISSUE_ACTUATOR_POWER_FAULT_PREFIX",
        "ISSUE_EMPTY_TANK_PREFIX",
        "ISSUE_FIRE_SHUTDOWN_PREFIX",
        "ISSUE_IRRIGATION_LOCKOUT_PREFIX",
        "ISSUE_MISSING_ENTITY_PREFIX",
        "ISSUE_UIS_CONFLICT_PREFIX",
        "delete_entry_repair_issues",
        "sync_coordinator_repairs",
    }
    assert ISSUE_MISSING_ENTITY_PREFIX == "missing_entity_"
    assert ISSUE_UIS_CONFLICT_PREFIX == "ac_infinity_mode_conflict_"
    assert ISSUE_IRRIGATION_LOCKOUT_PREFIX == "irrigation_lockout_"
    assert ISSUE_EMPTY_TANK_PREFIX == "empty_tank_"
    assert ISSUE_ACTUATOR_POWER_FAULT_PREFIX == "actuator_power_fault_"
    assert CONF_REPLACEMENT_ENTITY == "replacement_entity"
    assert CONF_REMOVE_ENTITY == "remove_entity"


def test_belongs_to_entry_and_delete_entry_repair_issues(hass: HomeAssistant) -> None:
    """Entry scoping rejects blank IDs and disambiguates underscore-prefixed sibling entries."""
    # Blank/whitespace entry_id never matches any issue ID, even malformed empty-suffix IDs.
    for blank in ("", "   ", "\t\n"):
        assert issues_mod._belongs_to_entry(f"{ISSUE_EMPTY_TANK_PREFIX}", blank) is False
        assert issues_mod._belongs_to_entry(f"{ISSUE_MISSING_ENTITY_PREFIX}_s", blank) is False

    assert issues_mod._belongs_to_entry(f"{ISSUE_EMPTY_TANK_PREFIX}box", "box") is True
    assert issues_mod._belongs_to_entry(f"{ISSUE_EMPTY_TANK_PREFIX}box", "  box  ") is True
    assert issues_mod._belongs_to_entry(f"{ISSUE_EMPTY_TANK_PREFIX}box_extra", "box") is False
    for prefix in (
        ISSUE_MISSING_ENTITY_PREFIX,
        ISSUE_UIS_CONFLICT_PREFIX,
        ISSUE_IRRIGATION_LOCKOUT_PREFIX,
        ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
    ):
        assert issues_mod._belongs_to_entry(f"{prefix}box_target", "box") is True
        assert issues_mod._belongs_to_entry(f"{prefix}boxother_target", "box") is False
    assert issues_mod._belongs_to_entry("unrelated_box_target", "box") is False

    # Populate issues across: target entry "box" (with/without data), underscore-prefixed
    # sibling "box_1", unrelated issue in DOMAIN, and another HA domain.
    _create_raw_issue(hass, issue_id=f"{ISSUE_EMPTY_TANK_PREFIX}box", data={"entry_id": "box"})
    _create_raw_issue(hass, issue_id=f"{ISSUE_MISSING_ENTITY_PREFIX}box_sensor.legacy", data=None)
    _create_raw_issue(
        hass,
        issue_id=f"{ISSUE_UIS_CONFLICT_PREFIX}box_number.uis",
        data={"mode_entity_id": "select.uis"},
    )
    _create_raw_issue(
        hass,
        issue_id=f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}box_z1",
        data={"entry_id": "box"},
    )
    _create_raw_issue(
        hass,
        issue_id=f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}box_fan.exh",
        data={"entry_id": "box"},
    )
    _create_raw_issue(
        hass,
        issue_id=f"{ISSUE_MISSING_ENTITY_PREFIX}box_1_sensor.sibling",
        data={"entry_id": "box_1"},
    )
    _create_raw_issue(hass, issue_id="custom_notice_box", data={"entry_id": "box"})
    _create_raw_issue(
        hass,
        domain="other_integration",
        issue_id=f"{ISSUE_EMPTY_TANK_PREFIX}box",
        data={"entry_id": "box"},
    )

    issue_reg = ir.async_get(hass)

    # Blank entry_id is a safe no-op that deletes nothing.
    delete_entry_repair_issues(hass, "")
    delete_entry_repair_issues(hass, "   ")
    assert len(issue_reg.issues) == 8

    # Deleting "box" removes all five managed issues for "box" (including data=None / missing
    # entry_id legacy entries) while preserving sibling "box_1", custom issues, and other domains.
    delete_entry_repair_issues(hass, "  box  ")
    assert issue_reg.async_get_issue(DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}box") is None
    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}box_sensor.legacy") is None
    )
    assert issue_reg.async_get_issue(DOMAIN, f"{ISSUE_UIS_CONFLICT_PREFIX}box_number.uis") is None
    assert issue_reg.async_get_issue(DOMAIN, f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}box_z1") is None
    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}box_fan.exh") is None
    )
    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}box_1_sensor.sibling")
        is not None
    )
    assert issue_reg.async_get_issue(DOMAIN, "custom_notice_box") is not None
    assert (
        issue_reg.async_get_issue("other_integration", f"{ISSUE_EMPTY_TANK_PREFIX}box") is not None
    )


def test_sync_skips_during_startup_grace_unloading_and_blank_entry_id(
    hass: HomeAssistant,
) -> None:
    """Startup grace, unloading, and blank entry IDs neither create nor prune Repair issues."""
    existing_id = f"{ISSUE_EMPTY_TANK_PREFIX}e_guard"
    _create_raw_issue(hass, issue_id=existing_id, data={"entry_id": "e_guard"})
    issue_reg = ir.async_get(hass)

    entry = _make_entry(
        entry_id="e_guard",
        data={CONF_TEMP_SENSORS: ["sensor.missing_temp"]},
    )

    # 1) Startup grace suppresses creation and preserves pre-existing issues.
    coord_grace = _StubCoordinator(hass=hass, entry=entry, is_unloading=False)
    sync_coordinator_repairs(coord_grace, _make_data(in_startup_grace=True))
    assert issue_reg.async_get_issue(DOMAIN, existing_id) is not None
    assert (
        issue_reg.async_get_issue(
            DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}e_guard_sensor.missing_temp"
        )
        is None
    )

    # 2) Unloading coordinator skips all Repair sync work.
    coord_unloading = _StubCoordinator(hass=hass, entry=entry, is_unloading=True)
    sync_coordinator_repairs(coord_unloading, _make_data(in_startup_grace=False))
    assert issue_reg.async_get_issue(DOMAIN, existing_id) is not None
    assert (
        issue_reg.async_get_issue(
            DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}e_guard_sensor.missing_temp"
        )
        is None
    )

    # 3) Blank entry_id is ignored safely without creating malformed issues.
    blank_entry = _make_entry(
        entry_id="   ",
        data={CONF_TEMP_SENSORS: ["sensor.missing_temp"]},
    )
    coord_blank = _StubCoordinator(hass=hass, entry=blank_entry)
    sync_coordinator_repairs(coord_blank, _make_data(status=ControllerStatus.FAULT_EMPTY_TANK))
    assert list(issue_reg.issues) == [(DOMAIN, existing_id)]


def test_missing_entity_detection_display_name_and_stale_pruning(hass: HomeAssistant) -> None:
    """Missing sensors/actuators open fixable warnings and auto-clear when restored or unbound."""
    hass.states.async_set("sensor.t_present", "23.5")
    hass.states.async_set("sensor.h_unavailable", STATE_UNAVAILABLE)
    hass.states.async_set("switch.light_unknown", STATE_UNKNOWN)
    hass.states.async_set("cover.shade_present", "open")

    lung_sub = _make_subentry(
        "lr1",
        SUBENTRY_TYPE_LUNG_ROOM,
        {
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_missing_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.h_unavailable"],
            CONF_SHADING_COVERS: ["cover.shade_present", "cover.shade_missing"],
        },
    )
    irr_sub = _make_subentry(
        "iz1",
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        {
            CONF_IRRIGATION_ACTUATOR: "valve.irr_missing",
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc_missing",
        },
    )
    entry = _make_entry(
        entry_id="tent_m",
        title="Fallback Title",
        data={
            CONF_NAME: "  Alpha Box  ",
            CONF_TEMP_SENSORS: ["sensor.t_present", "sensor.t_missing"],
            CONF_HUMIDITY_SENSORS: ["sensor.h_unavailable"],
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "grow_light",
                    "control": "switch.light_unknown",
                    "power_sensor": "sensor.light_w_missing",
                },
                {
                    "role": "exhaust_fan",
                    "control": "fan.exh_missing",
                    "mode_select": "select.exh_mode_missing",
                    "power_switch": "switch.exh_relay_missing",
                },
            ],
        },
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir_missing",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.cam_missing"}],
        },
        subentries=(lung_sub, irr_sub),
    )

    coord = _StubCoordinator(hass=hass, entry=entry)
    sync_coordinator_repairs(coord, _make_data())

    issue_reg = ir.async_get(hass)
    expected_missing = (
        "camera.cam_missing",
        "cover.shade_missing",
        "fan.exh_missing",
        "select.exh_mode_missing",
        "sensor.ir_missing",
        "sensor.light_w_missing",
        "sensor.room_missing_t",
        "sensor.t_missing",
        "sensor.vwc_missing",
        "switch.exh_relay_missing",
        "valve.irr_missing",
    )
    for eid in expected_missing:
        issue = issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}tent_m_{eid}")
        assert issue is not None, f"Missing expected repair issue for {eid}"
        assert issue.is_fixable is True
        assert issue.severity is ir.IssueSeverity.WARNING
        assert issue.translation_key == "missing_source_entity"
        assert issue.translation_placeholders == {
            "growbox": "Alpha Box",
            "entity_id": eid,
        }
        assert issue.data == {"entry_id": "tent_m", "missing_entity_id": eid}

    # Existing entities (even unavailable or unknown) never open missing_source_entity issues.
    for present_eid in (
        "sensor.t_present",
        "sensor.h_unavailable",
        "switch.light_unknown",
        "cover.shade_present",
    ):
        assert (
            issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}tent_m_{present_eid}")
            is None
        )

    # Restoring one entity and unbinding another clears those two issues while keeping the rest.
    hass.states.async_set("sensor.t_missing", "24.1")
    entry_rebound = _make_entry(
        entry_id="tent_m",
        title="",
        data={CONF_TEMP_SENSORS: ["sensor.t_present", "sensor.t_missing"]},
        options={CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir_missing"},
    )
    coord_rebound = _StubCoordinator(hass=hass, entry=entry_rebound)
    sync_coordinator_repairs(coord_rebound, _make_data())

    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}tent_m_sensor.t_missing")
        is None
    )
    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}tent_m_fan.exh_missing")
        is None
    )
    still_missing = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}tent_m_sensor.ir_missing"
    )
    assert still_missing is not None
    # Blank CONF_NAME and entry.title fall back to DEFAULT_NAME via entry_display_name.
    assert still_missing.translation_placeholders == {
        "growbox": DEFAULT_NAME,
        "entity_id": "sensor.ir_missing",
    }


def test_uis_conflict_repairs_creation_fallbacks_and_auto_clear(hass: HomeAssistant) -> None:
    """UIS mode conflicts populate flow metadata, trim blanks, strip prefixes, and auto-clear."""
    entry = _make_entry(entry_id="tent_uis", title="UIS Box")
    coord = _StubCoordinator(
        hass=hass,
        entry=entry,
        adapters={
            "number.light_lvl": _StubAdapter(
                role=ActuatorRole.GROW_LIGHT,
                mode_entity_id="  select.light_mode  ",
                mode_conflict=True,
            ),
            "exhaust_fan:number.exh_lvl": _StubAdapter(
                role=ActuatorRole.EXHAUST_FAN,
                mode_entity_id="   ",
                mode_conflict=True,
            ),
            "number.circ_lvl": _StubAdapter(
                role=ActuatorRole.CIRCULATION_FAN,
                mode_entity_id=None,
                mode_conflict=False,
            ),
            "   ": _StubAdapter(
                role=ActuatorRole.EXHAUST_FAN,
                mode_entity_id="select.ignored_blank_key",
                mode_conflict=True,
            ),
        },
    )

    sync_coordinator_repairs(coord, _make_data())
    issue_reg = ir.async_get(hass)

    light_issue = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_UIS_CONFLICT_PREFIX}tent_uis_number.light_lvl"
    )
    assert light_issue is not None
    assert light_issue.is_fixable is True
    assert light_issue.severity is ir.IssueSeverity.WARNING
    assert light_issue.translation_key == "ac_infinity_mode_conflict"
    assert light_issue.translation_placeholders == {
        "growbox": "UIS Box",
        "entity_id": "select.light_mode",
    }
    assert light_issue.data == {
        "entry_id": "tent_uis",
        "mode_entity_id": "select.light_mode",
        "actuator_id": "number.light_lvl",
        "role": ActuatorRole.GROW_LIGHT.value,
    }

    exh_issue = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_UIS_CONFLICT_PREFIX}tent_uis_exhaust_fan:number.exh_lvl"
    )
    assert exh_issue is not None
    assert exh_issue.translation_placeholders == {
        "growbox": "UIS Box",
        "entity_id": "number.exh_lvl",
    }
    assert exh_issue.data == {
        "entry_id": "tent_uis",
        "mode_entity_id": "",
        "actuator_id": "exhaust_fan:number.exh_lvl",
        "role": ActuatorRole.EXHAUST_FAN.value,
    }

    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_UIS_CONFLICT_PREFIX}tent_uis_number.circ_lvl")
        is None
    )
    assert len(issue_reg.issues) == 2

    # Clearing conflicts removes both UIS repair issues automatically.
    coord.adapters["number.light_lvl"].mode_conflict = False
    coord.adapters["exhaust_fan:number.exh_lvl"].mode_conflict = False
    sync_coordinator_repairs(coord, _make_data())
    assert len(issue_reg.issues) == 0


@pytest.mark.parametrize(
    ("ha_lang", "status", "event_codes", "expected_appliance"),
    [
        (
            "en",
            ControllerStatus.OPTIMAL,
            ("humidifier_tank_empty_or_idle",),
            "Humidifier",
        ),
        (
            "en-US",
            ControllerStatus.OPTIMAL,
            ("dehumidifier_tank_empty_or_idle",),
            "Dehumidifier",
        ),
        (
            "fr",
            ControllerStatus.OPTIMAL,
            ("humidifier_tank_empty_or_idle", "dehumidifier_tank_empty_or_idle"),
            "Humidifier & dehumidifier",
        ),
        (
            "en",
            ControllerStatus.FAULT_EMPTY_TANK,
            (),
            "Humidifier or dehumidifier",
        ),
        (
            "de-AT",
            ControllerStatus.OPTIMAL,
            ("humidifier_tank_empty_or_idle",),
            "Luftbefeuchter",
        ),
        (
            "DE_de",
            ControllerStatus.OPTIMAL,
            ("dehumidifier_tank_empty_or_idle",),
            "Luftentfeuchter",
        ),
        (
            "de",
            ControllerStatus.OPTIMAL,
            ("humidifier_tank_empty_or_idle", "dehumidifier_tank_empty_or_idle"),
            "Luftbefeuchter und Luftentfeuchter",
        ),
        (
            "de-CH",
            ControllerStatus.FAULT_EMPTY_TANK,
            ("custom_tank_empty_or_idle",),
            "Luftbefeuchter oder Luftentfeuchter",
        ),
    ],
)
def test_empty_tank_repair_variants_and_language_normalization(
    hass: HomeAssistant,
    ha_lang: str,
    status: ControllerStatus,
    event_codes: tuple[str, ...],
    expected_appliance: str,
) -> None:
    """Empty-tank notices resolve all appliance combinations and regional HA languages."""
    hass.config.language = ha_lang
    entry = _make_entry(entry_id="tent_tank", title="Tank Box")
    coord = _StubCoordinator(hass=hass, entry=entry)
    events = tuple(
        SafetyEvent(
            code=code,
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="appliance_low_wattage_check_tank",
        )
        for code in event_codes
    )

    sync_coordinator_repairs(coord, _make_data(status=status, safety_events=events))

    issue_reg = ir.async_get(hass)
    tank_id = f"{ISSUE_EMPTY_TANK_PREFIX}tent_tank"
    issue = issue_reg.async_get_issue(DOMAIN, tank_id)
    assert issue is not None
    assert issue.is_fixable is False
    assert issue.severity is ir.IssueSeverity.WARNING
    assert issue.translation_key == "empty_appliance_tank"
    assert issue.translation_placeholders == {
        "growbox": "Tank Box",
        "appliance": expected_appliance,
    }
    assert issue.data == {"entry_id": "tent_tank"}

    # Once neither FAULT_EMPTY_TANK nor any *_tank_empty_or_idle event is active, notice clears.
    non_tank_ev = SafetyEvent(
        code="botrytis_mold_ceiling",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        message_key="high_humidity_or_dew_point_mold_guard",
    )
    sync_coordinator_repairs(
        coord,
        _make_data(status=ControllerStatus.OPTIMAL, safety_events=(non_tank_ev,)),
    )
    assert issue_reg.async_get_issue(DOMAIN, tank_id) is None


def test_empty_tank_language_fallback_when_config_language_missing(hass: HomeAssistant) -> None:
    """Missing or non-string hass.config.language falls back safely to English."""
    entry = _make_entry(entry_id="tent_lang", title="Lang Box")
    coord = _StubCoordinator(hass=hass, entry=entry)
    with patch.object(hass.config, "language", None):
        sync_coordinator_repairs(coord, _make_data(status=ControllerStatus.FAULT_EMPTY_TANK))
    issue = ir.async_get(hass).async_get_issue(DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}tent_lang")
    assert issue is not None
    assert issue.translation_placeholders == {
        "growbox": "Lang Box",
        "appliance": "Humidifier or dehumidifier",
    }


def test_irrigation_lockout_repairs_localization_fallbacks_and_auto_clear(
    hass: HomeAssistant,
) -> None:
    """Locked irrigation zones open ERROR repair issues with localized reasons and auto-clear."""
    hass.config.language = "de-CH"
    entry = _make_entry(entry_id="tent_irr", title="Hydro Box")
    coord = _StubCoordinator(hass=hass, entry=entry)

    zones = {
        "z_leak": _make_zone_runtime(
            "z_leak",
            name="  Bed A  ",
            locked_status=IrrigationZoneStatus.LOCKED_LEAK,
        ),
        "z_blank_name": _make_zone_runtime(
            "z_blank_name",
            name="   ",
            locked_status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
        ),
        "z_unknown_reason": _make_zone_runtime(
            "z_unknown_reason",
            name="Bed Custom",
            locked_status=IrrigationZoneStatus.SOAKING,
        ),
        "z_idle": _make_zone_runtime(
            "z_idle",
            name="Healthy Bed",
            locked_status=None,
        ),
        "   ": _make_zone_runtime(
            "   ",
            name="Invalid Blank Key",
            locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
        ),
    }

    sync_coordinator_repairs(coord, _make_data(irrigation_zones=zones))
    issue_reg = ir.async_get(hass)

    leak_issue = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}tent_irr_z_leak"
    )
    assert leak_issue is not None
    assert leak_issue.is_fixable is True
    assert leak_issue.severity is ir.IssueSeverity.ERROR
    assert leak_issue.translation_key == "irrigation_zone_lockout"
    assert leak_issue.translation_placeholders == {
        "growbox": "Hydro Box",
        "zone": "Bed A",
        "reason": "Wasserleck erkannt",
    }
    assert leak_issue.data == {
        "entry_id": "tent_irr",
        "zone_id": "z_leak",
        "zone": "Bed A",
        "reason": "Wasserleck erkannt",
    }

    blank_name_issue = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}tent_irr_z_blank_name"
    )
    assert blank_name_issue is not None
    assert blank_name_issue.translation_placeholders == {
        "growbox": "Hydro Box",
        "zone": "z_blank_name",
        "reason": "kein Bodenfeuchte-Anstieg nach Bewässerung",
    }

    # Unmapped enum value falls back to raw status value via t_or.
    fallback_issue = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}tent_irr_z_unknown_reason"
    )
    assert fallback_issue is not None
    assert fallback_issue.translation_placeholders == {
        "growbox": "Hydro Box",
        "zone": "Bed Custom",
        "reason": IrrigationZoneStatus.SOAKING.value,
    }

    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}tent_irr_z_idle")
        is None
    )
    assert len(issue_reg.issues) == 3

    # Clearing lockouts auto-prunes all irrigation lockout issues.
    sync_coordinator_repairs(
        coord,
        _make_data(
            irrigation_zones={
                "z_leak": _make_zone_runtime("z_leak", name="Bed A", locked_status=None),
            }
        ),
    )
    assert len(issue_reg.issues) == 0


def test_power_fault_repairs_normalization_codes_dedup_friendly_names_and_room_scoping(
    hass: HomeAssistant,
) -> None:
    """Power-loss faults normalize IDs, cover all fault codes, resolve labels, and scope rooms."""
    # Register names across all three friendly_entity_name resolution paths:
    # 1) State friendly_name
    hass.states.async_set("light.main_led", "on", {"friendly_name": "Main Grow LED"})
    hass.states.async_set("fan.main_exh", "on", {"friendly_name": "Inline Exhaust"})
    hass.states.async_set("switch.circ_1", "on")
    hass.states.async_set("climate.room_ac", "cool", {"friendly_name": "Cellar Split AC"})
    # 2) Entity Registry name (verified with uppercase event target to prove lowercasing works)
    ent_reg = er.async_get(hass)
    ent_reg.async_get_or_create(
        "climate",
        "test_hw",
        "dual_split_uid",
        suggested_object_id="dual_split",
        original_name="Dual Tent Split",
    )
    # 3) No state or registry label for switch.circ_1 -> falls back to normalized entity_id

    entry = _make_entry(
        entry_id="tent_pf",
        title="Power Box",
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "  Light.Main_LED  "},
            ],
        },
    )

    events = (
        # Grow light no-power using entry fallback (target_id=None) + duplicate explicit target.
        SafetyEvent(
            code="grow_light_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="grow_light_zero_wattage_while_scheduled_on",
        ),
        SafetyEvent(
            code="grow_light_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="grow_light_zero_wattage_while_scheduled_on",
            target_id="  grow_light:Light.Main_LED  ",
        ),
        SafetyEvent(
            code="grow_light_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="grow_light_zero_wattage_while_scheduled_on",
            target_id="  grow_light:Light.Aux_LED  ",
        ),
        # All four growbox power_faults.py event codes with whitespace, role prefixes, case dupes.
        SafetyEvent(
            code="exhaust_fan_failure",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="exhaust_fan_zero_wattage_while_active",
            target_id="  exhaust_fan:Fan.Main_Exh  ",
        ),
        SafetyEvent(
            code="exhaust_fan_failure",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="exhaust_fan_zero_wattage_while_active",
            target_id="   ",
        ),
        SafetyEvent(
            code="circulation_fan_failure",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="circulation_fan_zero_wattage_while_active",
            target_id="circulation_fan:Switch.Circ_1",
        ),
        SafetyEvent(
            code="heater_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="heater_zero_wattage_while_active",
            target_id="  heater:Climate.Dual_Split  ",
        ),
        SafetyEvent(
            code="cooler_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="cooler_zero_wattage_while_active",
            target_id="cooler:climate.dual_split",
        ),
        # Non-no-power events must never create actuator_no_power Repair issues.
        SafetyEvent(
            code="grow_light_stuck_on",
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            message_key="grow_light_drawing_power_during_dark_period",
            target_id="light.stuck_lamp",
        ),
        SafetyEvent(
            code="ppfd_sensor_occluded",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="ppfd_sensor_zero_or_occluded_while_lit",
            target_id="sensor.ppfd",
        ),
        SafetyEvent(
            code="water_leak_detected",
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            message_key="emergency_water_leak_lockout",
        ),
    )

    room_faults = (
        "",
        "   ",
        "  cooler:Climate.Room_AC  ",
        "heater:climate.room_ac",
        "exhaust_fan:fan.main_exh",  # Already seen via growbox event -> deduplicated
    )

    coord = _StubCoordinator(hass=hass, entry=entry, is_primary_room_entry=True)
    sync_coordinator_repairs(
        coord,
        _make_data(safety_events=events, room_power_fault_entities=room_faults),
    )

    issue_reg = ir.async_get(hass)
    expected_labels = {
        "light.main_led": "Main Grow LED",
        "light.aux_led": "light.aux_led",
        "fan.main_exh": "Inline Exhaust",
        "switch.circ_1": "switch.circ_1",
        "climate.dual_split": "Dual Tent Split",
        "climate.room_ac": "Cellar Split AC",
    }
    power_issues = {
        issue_id: issue
        for (domain, issue_id), issue in issue_reg.issues.items()
        if domain == DOMAIN and issue_id.startswith(ISSUE_ACTUATOR_POWER_FAULT_PREFIX)
    }
    assert set(power_issues) == {
        f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}tent_pf_{eid}" for eid in expected_labels
    }
    for eid, expected_label in expected_labels.items():
        issue = power_issues[f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}tent_pf_{eid}"]
        assert issue.is_fixable is False
        assert issue.severity is ir.IssueSeverity.WARNING
        assert issue.translation_key == "actuator_no_power"
        assert issue.translation_placeholders == {
            "growbox": "Power Box",
            "actuator": expected_label,
        }
        assert issue.data == {"entry_id": "tent_pf", "entity_id": eid}

    # Losing primary room ownership automatically prunes shared lung-room power fault issues
    # while preserving growbox-local power fault issues.
    coord.is_primary_room_entry = False
    sync_coordinator_repairs(
        coord,
        _make_data(safety_events=events, room_power_fault_entities=room_faults),
    )
    assert (
        issue_reg.async_get_issue(
            DOMAIN, f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}tent_pf_climate.room_ac"
        )
        is None
    )
    assert (
        issue_reg.async_get_issue(
            DOMAIN, f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}tent_pf_climate.dual_split"
        )
        is not None
    )

    # grow_light_no_power with blank target_id and no bound grow light produces no issue.
    unbound_entry = _make_entry(entry_id="tent_unbound", title="Unbound Box")
    unbound_coord = _StubCoordinator(hass=hass, entry=unbound_entry, is_primary_room_entry=True)
    sync_coordinator_repairs(
        unbound_coord,
        _make_data(
            safety_events=(
                SafetyEvent(
                    code="grow_light_no_power",
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key="grow_light_zero_wattage_while_scheduled_on",
                    target_id="   ",
                ),
            ),
            room_power_fault_entities=("", "   "),
        ),
    )
    assert (
        any(
            issue_id.startswith(f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}tent_unbound_")
            for domain, issue_id in issue_reg.issues
            if domain == DOMAIN
        )
        is False
    )


def test_sync_pruning_preserves_other_domains_unrelated_ids_and_prefixed_siblings(
    hass: HomeAssistant,
) -> None:
    """Auto-pruning removes only stale managed issues belonging to the synced entry."""
    _create_raw_issue(hass, issue_id=f"{ISSUE_EMPTY_TANK_PREFIX}box", data={"entry_id": "box"})
    _create_raw_issue(
        hass,
        issue_id=f"{ISSUE_MISSING_ENTITY_PREFIX}box_1_sensor.sib",
        data={"entry_id": "box_1"},
    )
    _create_raw_issue(hass, issue_id="manual_notice_box", data={"entry_id": "box"})
    _create_raw_issue(
        hass,
        domain="other_domain",
        issue_id=f"{ISSUE_EMPTY_TANK_PREFIX}box",
        data={"entry_id": "box"},
    )

    entry = _make_entry(
        entry_id="box",
        title="Box",
        data={CONF_TEMP_SENSORS: ["sensor.active_missing"]},
    )
    coord = _StubCoordinator(hass=hass, entry=entry)
    sync_coordinator_repairs(coord, _make_data())

    issue_reg = ir.async_get(hass)
    assert issue_reg.async_get_issue(DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}box") is None
    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}box_sensor.active_missing")
        is not None
    )
    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}box_1_sensor.sib")
        is not None
    )
    assert issue_reg.async_get_issue(DOMAIN, "manual_notice_box") is not None
    assert issue_reg.async_get_issue("other_domain", f"{ISSUE_EMPTY_TANK_PREFIX}box") is not None


def test_native_config_entry_and_subentry_binding_and_unregistered_fallback(
    hass: HomeAssistant,
) -> None:
    """Registered entries bind config_entry_id/config_subentry_id; unregistered ones stay safe."""
    lung_sub = _make_subentry(
        "lr_sub",
        SUBENTRY_TYPE_LUNG_ROOM,
        {
            CONF_ROOM_TEMP_SENSORS: ["sensor.lr_only_missing", "sensor.shared_entry_and_sub"],
        },
    )
    irr_sub_a = _make_subentry(
        "iz_sub_a",
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        {
            CONF_IRRIGATION_ACTUATOR: "valve.iz_a_only",
            CONF_SOIL_MOISTURE_SENSOR: "sensor.shared_two_subs",
        },
    )
    irr_sub_b = _make_subentry(
        "iz_sub_b",
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        {
            CONF_SOIL_MOISTURE_SENSOR: "sensor.shared_two_subs",
        },
    )
    registered_entry = _make_entry(
        entry_id="reg_box",
        title="Registered Box",
        data={
            CONF_TEMP_SENSORS: ["sensor.entry_only_missing", "sensor.shared_entry_and_sub"],
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "light.reg_missing"},
            ],
        },
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.opt_missing",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.reg_cam_missing"}],
        },
        subentries=(lung_sub, irr_sub_a, irr_sub_b),
    )
    registered_entry.add_to_hass(hass)

    coord = _StubCoordinator(
        hass=hass,
        entry=registered_entry,
        adapters={
            "number.uis_port": _StubAdapter(
                role=ActuatorRole.EXHAUST_FAN,
                mode_entity_id="select.uis_mode",
                mode_conflict=True,
            ),
        },
    )
    sync_coordinator_repairs(
        coord,
        _make_data(
            status=ControllerStatus.FAULT_EMPTY_TANK,
            safety_events=(
                SafetyEvent(
                    code="exhaust_fan_failure",
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key="exhaust_fan_zero_wattage_while_active",
                    target_id="fan.reg_exh",
                ),
            ),
            irrigation_zones={
                "iz_sub_a": _make_zone_runtime(
                    "iz_sub_a",
                    name="Zone A",
                    locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                ),
                "unregistered_zone": _make_zone_runtime(
                    "unregistered_zone",
                    name="Ghost Zone",
                    locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                ),
            },
        ),
    )

    issue_reg = ir.async_get(hass)

    # Subentry-exclusive missing entities bind both config_entry_id and config_subentry_id.
    lr_missing = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}reg_box_sensor.lr_only_missing"
    )
    assert lr_missing is not None
    assert lr_missing.config_entry_id == "reg_box"
    assert lr_missing.config_subentry_id == "lr_sub"

    iz_missing = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}reg_box_valve.iz_a_only"
    )
    assert iz_missing is not None
    assert iz_missing.config_entry_id == "reg_box"
    assert iz_missing.config_subentry_id == "iz_sub_a"

    # Entry-level, option-level, binding-level, camera-level, and shared entities stay entry-bound.
    for eid in (
        "sensor.entry_only_missing",
        "sensor.shared_entry_and_sub",
        "sensor.shared_two_subs",
        "light.reg_missing",
        "sensor.opt_missing",
        "camera.reg_cam_missing",
    ):
        issue = issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}reg_box_{eid}")
        assert issue is not None
        assert issue.config_entry_id == "reg_box"
        assert issue.config_subentry_id is None

    # Irrigation lockouts bind config_subentry_id only when the zone matches a live subentry.
    iz_lock = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}reg_box_iz_sub_a"
    )
    assert iz_lock is not None
    assert iz_lock.config_entry_id == "reg_box"
    assert iz_lock.config_subentry_id == "iz_sub_a"

    ghost_lock = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}reg_box_unregistered_zone"
    )
    assert ghost_lock is not None
    assert ghost_lock.config_entry_id == "reg_box"
    assert ghost_lock.config_subentry_id is None

    # UIS conflict, empty tank, and power fault all bind config_entry_id natively.
    for issue_id in (
        f"{ISSUE_UIS_CONFLICT_PREFIX}reg_box_number.uis_port",
        f"{ISSUE_EMPTY_TANK_PREFIX}reg_box",
        f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}reg_box_fan.reg_exh",
    ):
        issue = issue_reg.async_get_issue(DOMAIN, issue_id)
        assert issue is not None
        assert issue.config_entry_id == "reg_box"
        assert issue.config_subentry_id is None

    # Sibling entry disambiguation honors config_entry_id even when issue.data is None.
    sibling_entry = _make_entry(entry_id="reg_box_1", title="Sibling")
    sibling_entry.add_to_hass(hass)
    ir.async_create_issue(
        hass,
        DOMAIN,
        f"{ISSUE_MISSING_ENTITY_PREFIX}reg_box_1_sensor.only_sib",
        config_entry_id="reg_box_1",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        data=None,
    )
    delete_entry_repair_issues(hass, "reg_box")
    assert (
        issue_reg.async_get_issue(DOMAIN, f"{ISSUE_MISSING_ENTITY_PREFIX}reg_box_1_sensor.only_sib")
        is not None
    )

    # Unregistered mock entry never raises HomeAssistantError and leaves bindings as None.
    unregistered = _make_entry(
        entry_id="unreg_box",
        title="Unregistered Box",
        data={CONF_TEMP_SENSORS: ["sensor.unreg_missing"]},
        subentries=(
            _make_subentry(
                "iz_unreg",
                SUBENTRY_TYPE_IRRIGATION_ZONE,
                {CONF_IRRIGATION_ACTUATOR: "valve.unreg_missing"},
            ),
        ),
    )
    unreg_coord = _StubCoordinator(
        hass=hass,
        entry=unregistered,
        adapters={
            "number.unreg_uis": _StubAdapter(
                role=ActuatorRole.EXHAUST_FAN,
                mode_entity_id="select.unreg_mode",
                mode_conflict=True,
            ),
        },
    )
    sync_coordinator_repairs(
        unreg_coord,
        _make_data(
            status=ControllerStatus.FAULT_EMPTY_TANK,
            safety_events=(
                SafetyEvent(
                    code="exhaust_fan_failure",
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key="exhaust_fan_zero_wattage_while_active",
                    target_id="fan.unreg_exh",
                ),
            ),
            irrigation_zones={
                "iz_unreg": _make_zone_runtime(
                    "iz_unreg",
                    name="Unreg Zone",
                    locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                ),
            },
        ),
    )
    for issue_id in (
        f"{ISSUE_MISSING_ENTITY_PREFIX}unreg_box_sensor.unreg_missing",
        f"{ISSUE_MISSING_ENTITY_PREFIX}unreg_box_valve.unreg_missing",
        f"{ISSUE_UIS_CONFLICT_PREFIX}unreg_box_number.unreg_uis",
        f"{ISSUE_EMPTY_TANK_PREFIX}unreg_box",
        f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}unreg_box_iz_unreg",
        f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}unreg_box_fan.unreg_exh",
    ):
        issue = issue_reg.async_get_issue(DOMAIN, issue_id)
        assert issue is not None
        assert issue.config_entry_id is None
        assert issue.config_subentry_id is None
