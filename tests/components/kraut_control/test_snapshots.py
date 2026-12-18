"""Syrupy snapshot tests for KrautControl entity platforms, diagnostics, and dashboard."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from types import MappingProxyType
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import CONF_NAME, Platform
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry, snapshot_platform
from syrupy.assertion import SnapshotAssertion

from custom_components.kraut_control import PLATFORMS
from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAILY_MAX_SECONDS,
    CONF_EXHAUST_FAN,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_ZONE_NAME,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOCS_GIT_REF,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.diagnostics import async_get_config_entry_diagnostics
from custom_components.kraut_control.frontend import build_dashboard_config

_FROZEN_NOW = "2026-12-09T12:00:00+00:00"
type SetupSnapshotEntry = Callable[[list[Platform]], Awaitable[MockConfigEntry]]


@pytest.fixture(name="setup_snapshot_entry")
def setup_snapshot_entry_fixture(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> SetupSnapshotEntry:
    """Create a deterministic, clock-frozen growbox entry with Lung Room, Irrigation, & Jar."""
    freezer.move_to(_FROZEN_NOW)

    async def _noop(_call: ServiceCall) -> None:
        return None

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("valve", ("open_valve", "close_valve")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)

    hass.states.async_set("sensor.snap_tent_t", "24.5")
    hass.states.async_set("sensor.snap_tent_h", "50.0")
    hass.states.async_set(
        "light.snap_led",
        "on",
        {"brightness": 255, "supported_color_modes": ["brightness"]},
    )
    hass.states.async_set("fan.snap_exhaust", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set("sensor.snap_power", "240.0")
    hass.states.async_set("sensor.snap_room_t", "21.0")
    hass.states.async_set("sensor.snap_room_h", "48.0")
    hass.states.async_set("valve.snap_pot1", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.snap_pot1_vwc", "52.0")
    hass.states.async_set("sensor.snap_jar1_rh", "61.0")

    async def _setup(platforms: list[Platform]) -> MockConfigEntry:
        entry = MockConfigEntry(
            domain=DOMAIN,
            version=CONFIG_ENTRY_VERSION,
            minor_version=CONFIG_ENTRY_MINOR_VERSION,
            entry_id="01KRAUTSNAPSHOTENTRY000000",
            unique_id="snapshot_growbox",
            title="Snapshot Growbox",
            data={
                CONF_NAME: "Snapshot Growbox",
                CONF_TEMP_SENSORS: ["sensor.snap_tent_t"],
                CONF_HUMIDITY_SENSORS: ["sensor.snap_tent_h"],
                CONF_GENETICS_TYPE: "photoperiod",
                CONF_INITIAL_PHASE: "early_flower",
                CONF_PHASE_DAY: 21,
                CONF_GROW_LIGHT: "light.snap_led",
                CONF_LIGHTS_ON_TIME: "06:00:00",
                CONF_EXHAUST_FAN: "fan.snap_exhaust",
                CONF_CARBON_FILTER_INSTALLED: True,
                CONF_CIRCULATION_FANS: [],
                CONF_OPERATING_MODE: "autopilot",
            },
            options={
                CONF_POWER_SENSOR: "sensor.snap_power",
                CONF_OUTDOOR_WEATHER_ENTITY: "weather.private_home",
            },
            subentries_data=[
                {
                    "subentry_id": "01KRAUTSNAPSUBLUNG00000000",
                    "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                    "title": "Basement Room",
                    "unique_id": "basement_room",
                    "data": MappingProxyType(
                        {
                            CONF_ROOM_NAME: "Basement Room",
                            CONF_ROOM_TEMP_SENSORS: ["sensor.snap_room_t"],
                            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.snap_room_h"],
                            CONF_MAX_ROOM_RH_PCT: 62.0,
                            CONF_STANDBY_RELEASE_POLICY: "release_only",
                            CONF_STANDBY_BASELINE_PRESET: "low",
                        }
                    ),
                },
                {
                    "subentry_id": "01KRAUTSNAPSUBIRR000000000",
                    "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                    "title": "Main Bed",
                    "unique_id": "main_bed",
                    "data": MappingProxyType(
                        {
                            CONF_ZONE_NAME: "Main Bed",
                            CONF_IRRIGATION_ACTUATOR: "valve.snap_pot1",
                            CONF_SUBSTRATE_TYPE: "coco_rockwool",
                            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                            CONF_SOIL_MOISTURE_SENSOR: "sensor.snap_pot1_vwc",
                            CONF_INTERVAL_HOURS: 24,
                            CONF_PULSE_SECONDS: 12,
                            CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                            CONF_DAILY_MAX_SECONDS: 180,
                        }
                    ),
                },
                {
                    "subentry_id": "01KRAUTSNAPSUBJAR000000000",
                    "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                    "title": "Cure Jar 1",
                    "unique_id": "cure_jar_1",
                    "data": MappingProxyType(
                        {
                            CONF_CONTAINER_NAME: "Cure Jar 1",
                            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.snap_jar1_rh",
                            CONF_BURP_ALERT_RH_PCT: 64.0,
                        }
                    ),
                },
            ],
        )
        entry.add_to_hass(hass)
        with patch("custom_components.kraut_control.PLATFORMS", tuple(platforms)):
            assert await hass.config_entries.async_setup(entry.entry_id)
            await hass.async_block_till_done()
        return entry

    return _setup


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
@pytest.mark.parametrize("platform", PLATFORMS)
async def test_platform_entity_snapshots(
    hass: HomeAssistant,
    entity_registry: er.EntityRegistry,
    snapshot: SnapshotAssertion,
    setup_snapshot_entry: SetupSnapshotEntry,
    platform: Platform,
) -> None:
    """Snapshot every entity state and registry metadata across all 7 platforms."""
    entry = await setup_snapshot_entry([platform])
    await snapshot_platform(hass, entity_registry, snapshot, entry.entry_id)
    assert await hass.config_entries.async_unload(entry.entry_id)


def _normalize_docs_ref(obj: object) -> object:
    """Replace the release-pinned GitHub ref so version bumps do not churn snapshots."""
    token = f"/blob/{DOCS_GIT_REF}/"
    if isinstance(obj, str):
        return obj.replace(token, "/blob/<DOCS_GIT_REF>/")
    if isinstance(obj, list):
        return [_normalize_docs_ref(item) for item in obj]
    if isinstance(obj, dict):
        return {k: _normalize_docs_ref(v) for k, v in obj.items()}
    return obj


async def test_diagnostics_and_dashboard_snapshots(
    hass: HomeAssistant,
    snapshot: SnapshotAssertion,
    setup_snapshot_entry: SetupSnapshotEntry,
) -> None:
    """Snapshot redacted diagnostics output and generated Lovelace sections dashboard."""
    entry = await setup_snapshot_entry(list(PLATFORMS))
    assert await async_get_config_entry_diagnostics(hass, entry) == snapshot
    dashboard = build_dashboard_config(hass)
    assert f"/blob/{DOCS_GIT_REF}/docs/guide" in str(dashboard)
    assert _normalize_docs_ref(dashboard) == snapshot
    assert await hass.config_entries.async_unload(entry.entry_id)
