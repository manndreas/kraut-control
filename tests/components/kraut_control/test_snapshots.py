"""Syrupy snapshot tests for KrautControl entity platforms, diagnostics, and dashboard."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Awaitable, Callable
from types import MappingProxyType
from typing import Final
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.diagnostics import REDACTED
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNAVAILABLE, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant import common as pha_common
from pytest_homeassistant.common import MockConfigEntry, snapshot_platform
from syrupy.assertion import SnapshotAssertion

from custom_components.kraut_control import PLATFORMS
from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAILY_MAX_SECONDS,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.diagnostics import async_get_config_entry_diagnostics
from custom_components.kraut_control.docs_links import docs_git_ref
from custom_components.kraut_control.frontend import build_dashboard_config

from ._helpers import async_noop_service, make_growbox_entry

_FROZEN_NOW: Final = "2026-12-09T12:00:00+00:00"
# Conditional reset button stays unavailable while no irrigation safety lockout is active.
_EXPECTED_UNAVAILABLE_SUFFIXES: Final[frozenset[str]] = frozenset({"_reset_irrigation_lockout"})
_REDACTED_FIXTURE_VALUES: Final[tuple[str, ...]] = (
    "Snapshot Growbox",
    "Basement Room",
    "Main Bed",
    "Cure Jar 1",
    "weather.private_home",
)

type SetupSnapshotEntry = Callable[[list[Platform]], Awaitable[MockConfigEntry]]


@pytest.fixture(name="setup_snapshot_entry")
async def setup_snapshot_entry_fixture(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> AsyncIterator[SetupSnapshotEntry]:
    """Create a deterministic, clock-frozen growbox entry with Lung Room, Irrigation, & Jar."""
    freezer.move_to(_FROZEN_NOW)

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("valve", ("open_valve", "close_valve")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, async_noop_service)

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

    created_entries: list[tuple[MockConfigEntry, tuple[Platform, ...]]] = []

    async def _setup(platforms: list[Platform]) -> MockConfigEntry:
        platform_tuple = tuple(platforms)
        entry = make_growbox_entry(
            entry_id="01KRAUTSNAPSHOTENTRY000000",
            unique_id="snapshot_growbox",
            name="Snapshot Growbox",
            temp_sensors=("sensor.snap_tent_t",),
            humidity_sensors=("sensor.snap_tent_h",),
            genetics_type="photoperiod",
            initial_phase="early_flower",
            phase_day=21,
            grow_light="light.snap_led",
            lights_on_time="06:00:00",
            exhaust_fan="fan.snap_exhaust",
            carbon_filter_installed=True,
            operating_mode="autopilot",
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
        with patch("custom_components.kraut_control.PLATFORMS", platform_tuple):
            assert await hass.config_entries.async_setup(entry.entry_id)
            await hass.async_block_till_done()
        created_entries.append((entry, platform_tuple))
        return entry

    try:
        yield _setup
    finally:
        for entry, platform_tuple in reversed(created_entries):
            if (
                hass.config_entries.async_get_entry(entry.entry_id) is not None
                and entry.state is ConfigEntryState.LOADED
            ):
                with patch("custom_components.kraut_control.PLATFORMS", platform_tuple):
                    await hass.config_entries.async_unload(entry.entry_id)
                    await hass.async_block_till_done()


def _assert_platform_entities_ready(
    hass: HomeAssistant,
    entity_registry: er.EntityRegistry,
    entry_id: str,
    platform: Platform,
) -> None:
    """Enforce pre-snapshot entity completeness, naming, unique ID, and availability guards."""
    registered = er.async_entries_for_config_entry(entity_registry, entry_id)
    assert registered, f"Platform {platform} registered zero entities"
    assert all(entity.domain == platform.value for entity in registered)
    assert all(entity.platform == DOMAIN for entity in registered)
    assert all(entity.has_entity_name for entity in registered)

    unique_ids = [entity.unique_id for entity in registered]
    assert len(unique_ids) == len(set(unique_ids)), f"Duplicate unique_ids on {platform}"
    assert all(uid.startswith(f"{entry_id}_") for uid in unique_ids)

    missing_states: list[str] = []
    unexpected_unavailable: list[str] = []
    expected_unavailable_seen: set[str] = set()
    for entity in registered:
        state = hass.states.get(entity.entity_id)
        if state is None:
            missing_states.append(entity.entity_id)
            continue
        matched_suffix = next(
            (s for s in _EXPECTED_UNAVAILABLE_SUFFIXES if entity.unique_id.endswith(s)),
            None,
        )
        if state.state == STATE_UNAVAILABLE:
            if matched_suffix is not None:
                expected_unavailable_seen.add(matched_suffix)
            else:
                unexpected_unavailable.append(entity.entity_id)
        elif matched_suffix is not None:
            pytest.fail(
                f"Expected {entity.entity_id} to be unavailable when inactive, got {state.state!r}"
            )

    assert not missing_states, f"Registered entities missing live state: {missing_states}"
    assert not unexpected_unavailable, (
        f"Entities unexpectedly unavailable before snapshot: {unexpected_unavailable}"
    )
    if platform is Platform.BUTTON:
        assert expected_unavailable_seen == _EXPECTED_UNAVAILABLE_SUFFIXES


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
@pytest.mark.parametrize("platform", PLATFORMS)
async def test_platform_entity_snapshots(
    hass: HomeAssistant,
    entity_registry: er.EntityRegistry,
    snapshot: SnapshotAssertion,
    setup_snapshot_entry: SetupSnapshotEntry,
    platform: Platform,
) -> None:
    """Snapshot every entity state and registry metadata across all 8 platforms."""
    entry = await setup_snapshot_entry([platform])
    _assert_platform_entities_ready(hass, entity_registry, entry.entry_id, platform)
    # Home Assistant 2027.1+ snapshot_platform rewrites disabled_by back to
    # INTEGRATION for entities recorded in _ENTITIES_DISABLED_BY_DEFAULT, while
    # snapshots are pinned against HA 2026.12.x where disabled_by stays None.
    # Remove this shim and regenerate snapshots once pyproject.toml bumps to 2027.1+.
    disabled_by_default = getattr(pha_common, "_ENTITIES_DISABLED_BY_DEFAULT", None)
    if isinstance(disabled_by_default, set):
        disabled_by_default.clear()

    await snapshot_platform(hass, entity_registry, snapshot, entry.entry_id)
    with patch("custom_components.kraut_control.PLATFORMS", (platform,)):
        assert await hass.config_entries.async_unload(entry.entry_id)


def _normalize_docs_ref(obj: object) -> object:
    """Replace the release-pinned GitHub ref so version bumps do not churn snapshots."""
    token = f"/blob/{docs_git_ref()}/"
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

    diagnostics = await async_get_config_entry_diagnostics(hass, entry)
    assert "entry" in diagnostics and "runtime" in diagnostics
    serialized_diag = json.dumps(diagnostics, allow_nan=False)
    assert REDACTED in serialized_diag
    for secret in _REDACTED_FIXTURE_VALUES:
        assert secret not in serialized_diag, f"Diagnostics leaked redacted value {secret!r}"
    assert diagnostics == snapshot

    dashboard = build_dashboard_config(hass, include_settings=True)
    serialized_dash = json.dumps(dashboard, allow_nan=False)
    assert dashboard.get("views"), "Dashboard snapshot must include at least one view"
    assert f"/blob/{docs_git_ref()}/docs/guide" in serialized_dash
    assert _normalize_docs_ref(dashboard) == snapshot
    assert await hass.config_entries.async_unload(entry.entry_id)
