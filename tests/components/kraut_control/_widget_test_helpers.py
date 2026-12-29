"""Shared setup helper for cockpit widget tests."""

from __future__ import annotations

from typing import Final

from homeassistant import config_entries
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_PULSE_SECONDS,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    IRRIGATION_MODE_INTERVAL,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SHARED_LUNG_ROOM_NEW,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    StandbyReleasePolicy,
    SubstrateType,
)

from ._helpers import make_growbox_entry

__all__ = ["setup_widget_tent"]

_STUB_SERVICES: Final[tuple[tuple[str, str], ...]] = (
    ("light", "turn_on"),
    ("light", "turn_off"),
    ("number", "set_value"),
    ("select", "select_option"),
    ("switch", "turn_on"),
    ("switch", "turn_off"),
    ("fan", "turn_on"),
    ("fan", "turn_off"),
    ("fan", "set_percentage"),
    ("cover", "open_cover"),
    ("cover", "close_cover"),
)


@callback
def _noop_service(_call: ServiceCall) -> None:
    """Handle stubbed actuator service calls on the event loop without executor hops."""


def _seed_default_states(hass: HomeAssistant) -> None:
    """Seed nominal tent, Lung-Room, and irrigation entity states for widget tests."""
    hass.states.async_set("sensor.wt_temp", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.wt_rh", "54.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "light.wt_lamp",
        "on",
        {"friendly_name": "Main LED", "brightness": 191, "supported_color_modes": ["brightness"]},
    )
    hass.states.async_set(
        "number.wt_exhaust",
        "4",
        {"friendly_name": "Exhaust Level", "min": 0, "max": 10, "step": 1},
    )
    hass.states.async_set(
        "select.wt_exhaust_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )
    hass.states.async_set("switch.wt_circ", "on", {"friendly_name": "Lower Clip Fan"})
    hass.states.async_set("sensor.wt_room_t", "21.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.wt_room_h", "48.0", {"unit_of_measurement": "%"})
    hass.states.async_set(
        "fan.wt_kwl",
        "on",
        {"friendly_name": "Room KWL", "percentage": 40},
    )
    hass.states.async_set(
        "cover.wt_shade",
        "open",
        {"friendly_name": "South Blind", "current_position": 100},
    )
    hass.states.async_set("switch.wt_pump", "off", {"friendly_name": "Drip Pump"})


def _register_stub_services(hass: HomeAssistant) -> None:
    """Register no-op actuator services without overwriting test-installed recorders."""
    for domain, svc in _STUB_SERVICES:
        if not hass.services.has_service(domain, svc):
            hass.services.async_register(domain, svc, _noop_service)


async def _attach_lung_room(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    *,
    share_from: MockConfigEntry | None,
) -> None:
    """Attach a default or shared Lung Room subentry and assert the flow completes."""
    lr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert lr.get("type") == FlowResultType.FORM, lr
    flow_id = lr.get("flow_id")
    assert isinstance(flow_id, str), lr

    if share_from is not None:
        src_sub_id = next(
            (
                sid
                for sid, sub in share_from.subentries.items()
                if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
            ),
            None,
        )
        if src_sub_id is None:
            msg = f"Entry {share_from.entry_id!r} has no Lung Room subentry to share"
            raise ValueError(msg)
        assert lr.get("step_id") == "user", lr
        done = await hass.config_entries.subentries.async_configure(
            flow_id,
            {CONF_SHARED_LUNG_ROOM_SOURCE: f"{share_from.entry_id}:{src_sub_id}"},
        )
    else:
        # When another tent already owns a Lung Room, step "user" shows the 1-click sharing picker.
        if lr.get("step_id") == "user":
            lr = await hass.config_entries.subentries.async_configure(
                flow_id,
                {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
            )
            assert lr.get("type") == FlowResultType.FORM, lr
            flow_id = lr.get("flow_id")
            assert isinstance(flow_id, str), lr
        assert lr.get("step_id") == "details", lr
        done = await hass.config_entries.subentries.async_configure(
            flow_id,
            {
                CONF_ROOM_NAME: "Living Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.wt_room_t"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.wt_room_h"],
                SECTION_LUNG_ROOM_VENTILATION: {
                    CONF_ROOM_VENTILATION_ENTITY: "fan.wt_kwl",
                },
                SECTION_LUNG_ROOM_APPLIANCES: {
                    CONF_SHADING_COVERS: ["cover.wt_shade"],
                },
                SECTION_LUNG_ROOM_LIMITS: {
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                    CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.RELEASE_ONLY.value,
                },
            },
        )
    assert done.get("type") == FlowResultType.CREATE_ENTRY, done
    await hass.async_block_till_done()


async def _attach_irrigation_zone(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    """Attach the default interval Irrigation Zone subentry and assert the flow completes."""
    irr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    assert irr.get("type") == FlowResultType.FORM, irr
    flow_id = irr.get("flow_id")
    assert isinstance(flow_id, str), irr
    done = await hass.config_entries.subentries.async_configure(
        flow_id,
        {
            CONF_ZONE_NAME: "Bed 1",
            CONF_IRRIGATION_ACTUATOR: "switch.wt_pump",
            CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 20,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
            },
        },
    )
    assert done.get("type") == FlowResultType.CREATE_ENTRY, done
    await hass.async_block_till_done()


async def setup_widget_tent(
    hass: HomeAssistant,
    *,
    name: str = "Widget Tent",
    with_light: bool = True,
    with_lung_room: bool = True,
    share_lung_room_from: MockConfigEntry | None = None,
    with_irrigation: bool = True,
    operating_mode: str = OperatingMode.AUTOPILOT.value,
    phase: str = GrowthPhase.EARLY_FLOWER.value,
    genetics: str = GeneticsType.PHOTOPERIOD.value,
    autoflower_hours: float = 18.0,
) -> MockConfigEntry:
    """Set up a full growbox entry with optional light, UIS fan, lung room, and irrigation."""
    if share_lung_room_from is not None and not with_lung_room:
        msg = "Cannot specify share_lung_room_from when with_lung_room is False"
        raise ValueError(msg)

    _seed_default_states(hass)
    _register_stub_services(hass)

    entry = make_growbox_entry(
        name=name,
        genetics_type=genetics,
        initial_phase=phase,
        operating_mode=operating_mode,
        temp_sensors=("sensor.wt_temp",),
        humidity_sensors=("sensor.wt_rh",),
        lights_on_time="10:00:00",
        grow_light="light.wt_lamp" if with_light else None,
        exhaust_fan="number.wt_exhaust",
        exhaust_mode_select="select.wt_exhaust_mode",
        circulation_fans=("switch.wt_circ",),
        options={
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
            CONF_AUTOFLOWER_HOURS_ON: autoflower_hours,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is config_entries.ConfigEntryState.LOADED

    if with_lung_room:
        await _attach_lung_room(hass, entry, share_from=share_lung_room_from)

    if with_irrigation:
        await _attach_irrigation_zone(hass, entry)

    return entry
