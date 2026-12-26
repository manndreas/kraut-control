"""Dedicated unit tests for KrautControl Home Assistant System Health."""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast

import pytest
from homeassistant.components.system_health import SystemHealthRegistration
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from custom_components.kraut_control import system_health as kc_system_health
from custom_components.kraut_control.const import DEFAULT_NAME, DOMAIN
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerStatus,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    OperatingMode,
    PriorityTier,
    RangeBand,
)
from custom_components.kraut_control.models import (
    DATA_DOMAIN,
    KrautControlDomainData,
    KrautControlRuntimeData,
)
from custom_components.kraut_control.system_health import async_register, system_health_info

_NOW_UTC = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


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
            actuator_id=f"valve.{zone_id}",
        ),
        telemetry=IrrigationZoneTelemetry(),
        result=IrrigationZoneResult(
            zone_id=zone_id,
            status=status,
            command=ActuatorCommand(
                actuator_id=f"valve.{zone_id}",
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                level_pct=0.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
                if locked_status is not None
                else PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key=status.value,
            ),
            state=IrrigationZonePersistentState(locked_status=locked_status),
            target_vwc_band=RangeBand(low=35.0, high=55.0),
        ),
    )


def _make_coordinator_data(
    *,
    status: ControllerStatus = ControllerStatus.OPTIMAL,
    sensor_degraded: bool = False,
    in_startup_grace: bool = False,
    irrigation_zones: dict[str, IrrigationZoneRuntime] | None = None,
) -> GrowboxCoordinatorData:
    return GrowboxCoordinatorData(
        snapshot=cast(Any, SimpleNamespace(now_utc=_NOW_UTC)),
        result=cast(Any, SimpleNamespace(status=status)),
        room_arbitration=None,
        irrigation_zones=irrigation_zones if irrigation_zones is not None else {},
        sensor_degraded=sensor_degraded,
        in_startup_grace=in_startup_grace,
    )


def _make_runtime_data(
    *,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    data: GrowboxCoordinatorData | None = None,
    is_unloading: bool = False,
) -> KrautControlRuntimeData:
    return KrautControlRuntimeData(
        store=cast(Any, object()),
        state=cast(Any, SimpleNamespace(operating_mode=operating_mode)),
        startup_grace=cast(Any, object()),
        override_tracker=cast(Any, object()),
        adapters={},
        coordinator=cast(Any, SimpleNamespace(data=data, is_unloading=is_unloading)),
    )


def _make_entry(
    entry_id: str,
    *,
    title: str = "Tent",
    conf_name: object = ...,
    runtime_data: object = ...,
) -> Any:
    data: dict[str, object] = {}
    if conf_name is not ...:
        data[CONF_NAME] = conf_name
    attrs: dict[str, object] = {
        "entry_id": entry_id,
        "title": title,
        "data": data,
    }
    if runtime_data is not ...:
        attrs["runtime_data"] = runtime_data
    return SimpleNamespace(**attrs)


def _make_hass(
    entries: list[Any],
    *,
    language: object = "en",
    include_config: bool = True,
    domain_data: object = ...,
) -> HomeAssistant:
    hass_data: dict[Any, Any] = {}
    if domain_data is not ...:
        hass_data[DATA_DOMAIN] = domain_data
    config_entries = SimpleNamespace(
        async_loaded_entries=lambda domain: list(entries) if domain == DOMAIN else []
    )
    config = SimpleNamespace(language=language) if include_config else None
    return cast(
        HomeAssistant,
        SimpleNamespace(
            config_entries=config_entries,
            config=config,
            data=hass_data,
        ),
    )


def test_module_exports_and_async_register() -> None:
    """Verify explicit public API exports and System Health callback registration."""
    assert kc_system_health.__all__ == [
        "async_register",
        "system_health_info",
    ]
    hass = _make_hass([])
    registration = SystemHealthRegistration(hass=hass, domain=DOMAIN)

    async_register(hass, registration)

    assert registration.info_callback is system_health_info
    assert registration.manage_url is None


async def test_no_loaded_entries_returns_zero_without_mutating_hass_data() -> None:
    """Return minimal zero count and never initialize domain data when no entries exist."""
    hass = _make_hass([])

    info = await system_health_info(hass)

    assert info == {"loaded_growboxes": 0}
    assert DATA_DOMAIN not in hass.data


async def test_inactive_unloading_and_missing_runtime_entries_excluded() -> None:
    """Exclude entries without active KrautControlRuntimeData or currently unloading."""
    unloading_data = _make_coordinator_data(
        status=ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        sensor_degraded=True,
        in_startup_grace=False,
        irrigation_zones={
            "z_unloading": _make_zone_runtime(
                "z_unloading",
                name="Draining Pot",
                locked_status=IrrigationZoneStatus.LOCKED_LEAK,
            )
        },
    )
    inactive_entries = [
        _make_entry("e_no_attr", title="No Attr"),
        _make_entry("e_none", title="None Runtime", runtime_data=None),
        _make_entry(
            "e_wrong_type",
            title="Wrong Type",
            runtime_data=SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False)),
        ),
        _make_entry(
            "e_unloading",
            title="Unloading Tent",
            runtime_data=_make_runtime_data(
                operating_mode=OperatingMode.AUTOPILOT,
                data=unloading_data,
                is_unloading=True,
            ),
        ),
    ]

    # When every loaded entry lacks active runtime, report zero loaded growboxes cleanly.
    hass_all_inactive = _make_hass(inactive_entries)
    assert await system_health_info(hass_all_inactive) == {"loaded_growboxes": 0}
    assert DATA_DOMAIN not in hass_all_inactive.data

    # When mixed with an active entry, only the active entry contributes to counts/status.
    active_entry = _make_entry(
        "e_active",
        title="Healthy Tent",
        runtime_data=_make_runtime_data(
            operating_mode=OperatingMode.STANDBY,
            data=_make_coordinator_data(),
        ),
    )
    hass_mixed = _make_hass([*inactive_entries, active_entry])
    assert await system_health_info(hass_mixed) == {
        "loaded_growboxes": 1,
        "autopilot_growboxes": 0,
        "shared_lung_rooms": 0,
        "configured_irrigation_zones": 0,
        "active_safety_lockouts": "none",
        "degraded_sensor_zones": "none",
    }


async def test_operating_modes_and_none_coordinator_data() -> None:
    """Count Autopilot and Manual as active control and tolerate None coordinator data."""
    entries = [
        _make_entry(
            "e_auto",
            title="Auto",
            runtime_data=_make_runtime_data(
                operating_mode=OperatingMode.AUTOPILOT,
                data=_make_coordinator_data(),
            ),
        ),
        _make_entry(
            "e_manual",
            title="Manual",
            runtime_data=_make_runtime_data(
                operating_mode=OperatingMode.MANUAL,
                data=_make_coordinator_data(),
            ),
        ),
        _make_entry(
            "e_advisor",
            title="Advisor",
            runtime_data=_make_runtime_data(
                operating_mode=OperatingMode.ADVISOR,
                data=_make_coordinator_data(),
            ),
        ),
        _make_entry(
            "e_standby",
            title="Standby",
            runtime_data=_make_runtime_data(
                operating_mode=OperatingMode.STANDBY,
                data=_make_coordinator_data(),
            ),
        ),
        _make_entry(
            "e_pending",
            title="Pending First Tick",
            runtime_data=_make_runtime_data(
                operating_mode=OperatingMode.AUTOPILOT,
                data=None,
            ),
        ),
    ]
    hass = _make_hass(entries)

    info = await system_health_info(hass)

    assert info["loaded_growboxes"] == 5
    assert info["autopilot_growboxes"] == 3
    assert info["configured_irrigation_zones"] == 0
    assert info["active_safety_lockouts"] == "none"
    assert info["degraded_sensor_zones"] == "none"


async def test_display_name_and_blank_zone_name_fallbacks() -> None:
    """Use entry_display_name precedence and fall back to zone_id when zone name is blank."""
    entries = [
        _make_entry(
            "e_conf_name",
            title="Stale Title",
            conf_name="  Canopy Box  ",
            runtime_data=_make_runtime_data(
                data=_make_coordinator_data(
                    sensor_degraded=True,
                    irrigation_zones={
                        "sub_blank": _make_zone_runtime(
                            "sub_blank",
                            name="   ",
                            locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                        ),
                        "sub_trimmed": _make_zone_runtime(
                            "sub_trimmed",
                            name="  Pot A  ",
                            locked_status=IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
                        ),
                    },
                )
            ),
        ),
        _make_entry(
            "e_title_fallback",
            title="  Title Fallback  ",
            conf_name="   ",
            runtime_data=_make_runtime_data(
                data=_make_coordinator_data(
                    status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
                    sensor_degraded=True,
                )
            ),
        ),
        _make_entry(
            "e_default_fallback",
            title="   ",
            conf_name="",
            runtime_data=_make_runtime_data(
                data=_make_coordinator_data(sensor_degraded=True),
            ),
        ),
    ]
    hass = _make_hass(entries)

    info = await system_health_info(hass)

    assert info["loaded_growboxes"] == 3
    assert info["configured_irrigation_zones"] == 2
    assert info["degraded_sensor_zones"] == f"Canopy Box, {DEFAULT_NAME}, Title Fallback"
    assert info["active_safety_lockouts"] == (
        "Canopy Box/Pot A (locked_pulse_watchdog); "
        "Canopy Box/sub_blank (locked_daily_cap); "
        "Title Fallback (emergency_thermal_cutoff)"
    )


async def test_deterministic_ordering_independent_of_input_order() -> None:
    """Produce identical ordering across arbitrary entry and irrigation-zone dict orders."""
    entry_zulu = _make_entry(
        "e_z",
        title="Zulu Tent",
        runtime_data=_make_runtime_data(
            data=_make_coordinator_data(
                status=ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
                sensor_degraded=True,
                irrigation_zones={
                    "z2": _make_zone_runtime(
                        "z2",
                        name="Zone B",
                        locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                    ),
                    "z1": _make_zone_runtime(
                        "z1",
                        name="zone a",
                        locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
                    ),
                },
            )
        ),
    )
    entry_alpha = _make_entry(
        "e_a",
        title="alpha tent",
        runtime_data=_make_runtime_data(
            data=_make_coordinator_data(
                sensor_degraded=True,
                irrigation_zones={
                    "z_second": _make_zone_runtime(
                        "z_second",
                        name="Bed",
                        locked_status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
                    ),
                    "z_first": _make_zone_runtime(
                        "z_first",
                        name="Bed",
                        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                    ),
                },
            )
        ),
    )
    entry_tie_b = _make_entry(
        "e_tie_2",
        title="Clone Box",
        runtime_data=_make_runtime_data(
            data=_make_coordinator_data(
                status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
            )
        ),
    )
    entry_tie_a = _make_entry(
        "e_tie_1",
        title="Clone Box",
        runtime_data=_make_runtime_data(
            data=_make_coordinator_data(
                status=ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            )
        ),
    )

    forward = await system_health_info(
        _make_hass([entry_zulu, entry_tie_b, entry_alpha, entry_tie_a])
    )
    reversed_order = await system_health_info(
        _make_hass([entry_tie_a, entry_alpha, entry_tie_b, entry_zulu])
    )

    assert forward == reversed_order
    assert forward["degraded_sensor_zones"] == "alpha tent, Zulu Tent"
    assert forward["active_safety_lockouts"] == (
        "alpha tent/Bed (locked_daily_cap); "
        "alpha tent/Bed (locked_no_moisture_response); "
        "Clone Box (emergency_leak_lockout); "
        "Clone Box (emergency_thermal_cutoff); "
        "Zulu Tent (emergency_leak_lockout); "
        "Zulu Tent/zone a (locked_empty_reservoir); "
        "Zulu Tent/Zone B (locked_leak)"
    )


async def test_all_safety_lockouts_non_lockouts_and_startup_grace() -> None:
    """Cover every P0/irrigation lockout status, non-lockout statuses, and startup grace."""
    all_zone_lockouts = {
        "z_1": _make_zone_runtime("z_1", name="Z1", locked_status=IrrigationZoneStatus.LOCKED_LEAK),
        "z_2": _make_zone_runtime(
            "z_2", name="Z2", locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
        ),
        "z_3": _make_zone_runtime(
            "z_3", name="Z3", locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP
        ),
        "z_4": _make_zone_runtime(
            "z_4", name="Z4", locked_status=IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
        ),
        "z_5": _make_zone_runtime(
            "z_5", name="Z5", locked_status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE
        ),
        "z_6": _make_zone_runtime("z_6", name="Z6", locked_status=None),
    }
    entries = [
        _make_entry(
            "e_1",
            title="Tent A",
            runtime_data=_make_runtime_data(
                data=_make_coordinator_data(
                    status=ControllerStatus.FAULT_EMPTY_TANK,
                    sensor_degraded=True,
                    in_startup_grace=True,
                    irrigation_zones=all_zone_lockouts,
                )
            ),
        ),
        _make_entry(
            "e_2",
            title="Tent B",
            runtime_data=_make_runtime_data(
                data=_make_coordinator_data(
                    status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
                    sensor_degraded=False,
                    in_startup_grace=False,
                )
            ),
        ),
    ]
    hass = _make_hass(entries)

    info = await system_health_info(hass)

    assert info["configured_irrigation_zones"] == 6
    # Startup grace suppresses degraded-sensor reporting.
    assert info["degraded_sensor_zones"] == "none"
    assert info["active_safety_lockouts"] == (
        "Tent A/Z1 (locked_leak); "
        "Tent A/Z2 (locked_empty_reservoir); "
        "Tent A/Z3 (locked_daily_cap); "
        "Tent A/Z4 (locked_pulse_watchdog); "
        "Tent A/Z5 (locked_no_moisture_response); "
        "Tent B (emergency_thermal_cutoff)"
    )


async def test_shared_lung_room_count_read_only() -> None:
    """Report active lung-room count from DATA_DOMAIN without side-effect initialization."""
    entry = _make_entry(
        "e_1",
        title="Room Tent",
        runtime_data=_make_runtime_data(data=_make_coordinator_data()),
    )

    # Missing DATA_DOMAIN -> 0, and hass.data remains untouched.
    hass_missing = _make_hass([entry])
    assert (await system_health_info(hass_missing))["shared_lung_rooms"] == 0
    assert DATA_DOMAIN not in hass_missing.data

    # Unexpected non-KrautControlDomainData value -> 0.
    hass_corrupt = _make_hass([entry], domain_data={"unexpected": True})
    assert (await system_health_info(hass_corrupt))["shared_lung_rooms"] == 0

    # Valid KrautControlDomainData -> reports live shared_room_count.
    domain_data = KrautControlDomainData(
        startup_grace=cast(Any, object()),
        lung_room=cast(Any, SimpleNamespace(shared_room_count=3)),
    )
    hass_valid = _make_hass([entry], domain_data=domain_data)
    assert (await system_health_info(hass_valid))["shared_lung_rooms"] == 3


@pytest.mark.parametrize(
    ("language", "include_config", "expected_none"),
    [
        ("en", True, "none"),
        ("de", True, "Keine"),
        ("de-AT", True, "Keine"),
        ("  DE_ch  ", True, "Keine"),
        ("fr", True, "none"),
        (None, True, "none"),
        ("", True, "none"),
        ("   ", True, "none"),
        (123, True, "none"),
        (None, False, "none"),
    ],
)
async def test_language_normalization_for_none_label(
    language: object,
    include_config: bool,
    expected_none: str,
) -> None:
    """Resolve localized none_value cleanly across regional, blank, invalid, or missing config."""
    entry = _make_entry(
        "e_1",
        title="Locale Tent",
        runtime_data=_make_runtime_data(data=_make_coordinator_data()),
    )
    hass = _make_hass([entry], language=language, include_config=include_config)

    info = await system_health_info(hass)

    assert info["active_safety_lockouts"] == expected_none
    assert info["degraded_sensor_zones"] == expected_none
