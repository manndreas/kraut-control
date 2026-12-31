"""Unit tests for cross-platform capability orphan cleanup in ``entity_cleanup.py``."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import cast

import pytest
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import entity_cleanup as cleanup_mod
from custom_components.kraut_control.advisors.capabilities import grow_light_dimmable_status
from custom_components.kraut_control.binary_sensor import IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION
from custom_components.kraut_control.binary_sensor import (
    _has_reservoir_sensor as binary_sensor_has_reservoir_sensor,
)
from custom_components.kraut_control.bindings import form_draft_to_stored_bindings
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_GROW_LIGHT,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.entity_cleanup import (
    cleanup_orphaned_capability_entities,
    cleanup_orphaned_dimmable_light_entities,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry

from ._stubs import (
    FakeEntityCoordinator,
    StubAdapter,
    as_coordinator,
    make_subentry,
    register_entity,
)

_DIMMABLE_SPECS: tuple[tuple[Platform, str], ...] = (
    (Platform.SELECT, "light_intensity_mode"),
    (Platform.NUMBER, "max_light_intensity"),
    (Platform.NUMBER, "sunrise_ramp_duration"),
    (Platform.SWITCH, "inspection_dim_enabled"),
)


@dataclass(frozen=True, slots=True)
class _FakeSubentryDesc:
    """Minimal subentry description satisfying ``_SubentryCapabilityDesc``."""

    key: str
    capability_fn: Callable[[Mapping[str, object]], bool]


def _as_entry(entry: MockConfigEntry) -> KrautControlConfigEntry:
    """Cast ``MockConfigEntry`` to ``KrautControlConfigEntry`` for strict typing."""
    return cast(KrautControlConfigEntry, entry)


def _is_registered(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    domain: Platform | str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> bool:
    """Return True when the KrautControl entity exists in ``ent_reg``."""
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    return ent_reg.async_get_entity_id(str(domain), DOMAIN, uid) is not None


def test_module_exports_and_constants() -> None:
    """Verify sorted public exports and shared constant alignment."""
    assert cleanup_mod.__all__ == (
        "cleanup_orphaned_capability_entities",
        "cleanup_orphaned_dimmable_light_entities",
    )
    assert cleanup_mod._RESERVOIR_SENSOR_KEYS == (
        CONF_EC_SENSOR,
        CONF_PH_SENSOR,
        CONF_WATER_TEMP_SENSOR,
    )
    assert cleanup_mod._POWER_TELEMETRY_CLASS_ENTITIES == (
        (Platform.SENSOR, "lifetime_energy"),
        (Platform.SENSOR, "run_electricity_cost"),
        (Platform.SENSOR, "projected_run_electricity_cost"),
    )


def test_remove_registered_entity_guards_blank_identifiers_and_scopes_removal(
    hass: HomeAssistant,
) -> None:
    """Blank identifiers return 0 safely; valid removals respect subentry scope."""
    ent_reg = er.async_get(hass)
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_guard", title="Tent")
    entry.add_to_hass(hass)

    register_entity(ent_reg, entry=entry, domain=Platform.SENSOR, key="canopy_co2")
    register_entity(
        ent_reg, entry=entry, domain=Platform.SENSOR, key="reservoir_ec", subentry_id="sub_1"
    )
    register_entity(
        ent_reg, entry=entry, domain=Platform.SENSOR, key="reservoir_ec", subentry_id="sub_2"
    )

    # Blank entry_id, domain_name, key, or subentry_id must not raise ValueError or mutate registry.
    assert cleanup_mod._remove_registered_entity(ent_reg, "", Platform.SENSOR, "canopy_co2") == 0
    assert cleanup_mod._remove_registered_entity(ent_reg, "   ", Platform.SENSOR, "canopy_co2") == 0
    assert cleanup_mod._remove_registered_entity(ent_reg, entry.entry_id, "", "canopy_co2") == 0
    assert cleanup_mod._remove_registered_entity(ent_reg, entry.entry_id, "   ", "canopy_co2") == 0
    assert cleanup_mod._remove_registered_entity(ent_reg, entry.entry_id, Platform.SENSOR, "") == 0
    assert (
        cleanup_mod._remove_registered_entity(ent_reg, entry.entry_id, Platform.SENSOR, "  ") == 0
    )
    assert (
        cleanup_mod._remove_registered_entity(
            ent_reg, entry.entry_id, Platform.SENSOR, "reservoir_ec", subentry_id=""
        )
        == 0
    )
    assert (
        cleanup_mod._remove_registered_entity(
            ent_reg, entry.entry_id, Platform.SENSOR, "reservoir_ec", subentry_id="   "
        )
        == 0
    )

    assert _is_registered(ent_reg, entry.entry_id, Platform.SENSOR, "canopy_co2")
    assert _is_registered(
        ent_reg, entry.entry_id, Platform.SENSOR, "reservoir_ec", subentry_id="sub_1"
    )
    assert _is_registered(
        ent_reg, entry.entry_id, Platform.SENSOR, "reservoir_ec", subentry_id="sub_2"
    )

    # Removing growbox entity returns 1 once, then 0 on repeat.
    assert (
        cleanup_mod._remove_registered_entity(
            ent_reg, entry.entry_id, " sensor ", "canopy_co2", subentry_id=None
        )
        == 1
    )
    assert (
        cleanup_mod._remove_registered_entity(
            ent_reg, entry.entry_id, Platform.SENSOR, "canopy_co2"
        )
        == 0
    )

    # Removing one subentry entity leaves sibling subentry intact.
    assert (
        cleanup_mod._remove_registered_entity(
            ent_reg, entry.entry_id, Platform.SENSOR, "reservoir_ec", subentry_id="sub_1"
        )
        == 1
    )
    assert not _is_registered(
        ent_reg, entry.entry_id, Platform.SENSOR, "reservoir_ec", subentry_id="sub_1"
    )
    assert _is_registered(
        ent_reg, entry.entry_id, Platform.SENSOR, "reservoir_ec", subentry_id="sub_2"
    )


@pytest.mark.parametrize(
    ("data", "expected"),
    [
        ({}, False),
        ({CONF_EC_SENSOR: None, CONF_PH_SENSOR: "", CONF_WATER_TEMP_SENSOR: "   "}, False),
        ({CONF_EC_SENSOR: 123, CONF_PH_SENSOR: True, CONF_WATER_TEMP_SENSOR: ["sensor.wt"]}, False),
        ({CONF_EC_SENSOR: "sensor.ec"}, True),
        ({CONF_PH_SENSOR: " sensor.ph "}, True),
        ({CONF_WATER_TEMP_SENSOR: "sensor.water_temp"}, True),
    ],
)
def test_has_reservoir_sensor_matches_binary_sensor_gate(
    data: Mapping[str, object],
    expected: bool,
) -> None:
    """Reservoir-sensor detection ignores whitespace/non-strings and matches binary_sensor.py."""
    assert cleanup_mod._has_reservoir_sensor(data) is expected
    assert binary_sensor_has_reservoir_sensor(data) is expected


def test_remove_unsupported_subentry_descriptions_reuses_single_pass_iterable(
    hass: HomeAssistant,
) -> None:
    """Single-pass description iterables are materialized once across multiple subentries."""
    ent_reg = er.async_get(hass)
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_iter", title="Tent")
    entry.add_to_hass(hass)

    sub_a = make_subentry(subentry_type=SUBENTRY_TYPE_CURING_CONTAINER, subentry_id="jar_a")
    sub_b = make_subentry(subentry_type=SUBENTRY_TYPE_CURING_CONTAINER, subentry_id="jar_b")
    register_entity(
        ent_reg, entry=entry, domain=Platform.SENSOR, key="opt_sensor", subentry_id="jar_a"
    )
    register_entity(
        ent_reg, entry=entry, domain=Platform.SENSOR, key="opt_sensor", subentry_id="jar_b"
    )

    descs = (
        _FakeSubentryDesc(key="always_on", capability_fn=lambda _d: True),
        _FakeSubentryDesc(key="opt_sensor", capability_fn=lambda _d: False),
    )
    removed = cleanup_mod._remove_unsupported_subentry_descriptions(
        ent_reg,
        entry.entry_id,
        Platform.SENSOR,
        (sub_a, sub_b),
        (desc for desc in descs),
    )
    assert removed == 2
    assert not _is_registered(
        ent_reg, entry.entry_id, Platform.SENSOR, "opt_sensor", subentry_id="jar_a"
    )
    assert not _is_registered(
        ent_reg, entry.entry_id, Platform.SENSOR, "opt_sensor", subentry_id="jar_b"
    )

    # Empty subentries iterable returns 0 cleanly.
    assert (
        cleanup_mod._remove_unsupported_subentry_descriptions(
            ent_reg, entry.entry_id, Platform.SENSOR, (), descs
        )
        == 0
    )


def test_dimmable_light_cleanup_cold_boot_unknown_and_dimmable_preserve_entities(
    hass: HomeAssistant,
) -> None:
    """Unknown cold-boot (None) and dimmable (True) lights preserve dimmable-light entities."""
    ent_reg = er.async_get(hass)

    # Cold-boot unknown light (neither live state nor registry color modes -> status is None).
    cold_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_cold",
        title="Cold Boot Tent",
        data={
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {CONF_GROW_LIGHT: "light.cold_unknown_grow"}
            )
        },
    )
    cold_entry.add_to_hass(hass)
    for domain, key in _DIMMABLE_SPECS:
        register_entity(ent_reg, entry=cold_entry, domain=domain, key=key)

    assert grow_light_dimmable_status(hass, "light.cold_unknown_grow") is None
    assert cleanup_orphaned_dimmable_light_entities(hass, _as_entry(cold_entry)) == 0
    for domain, key in _DIMMABLE_SPECS:
        assert _is_registered(ent_reg, cold_entry.entry_id, domain, key)

    # Dimmable light (live brightness color mode -> status is True).
    hass.states.async_set(
        "light.dimmable_led",
        "on",
        {"supported_color_modes": ["brightness"]},
    )
    dim_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_dim",
        title="Dimmable Tent",
        data={
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {CONF_GROW_LIGHT: "light.dimmable_led"}
            )
        },
    )
    dim_entry.add_to_hass(hass)
    for domain, key in _DIMMABLE_SPECS:
        register_entity(ent_reg, entry=dim_entry, domain=domain, key=key)

    assert grow_light_dimmable_status(hass, "light.dimmable_led") is True
    assert cleanup_orphaned_dimmable_light_entities(hass, _as_entry(dim_entry)) == 0
    for domain, key in _DIMMABLE_SPECS:
        assert _is_registered(ent_reg, dim_entry.entry_id, domain, key)


def test_dimmable_light_cleanup_prunes_non_dimmable_without_touching_others(
    hass: HomeAssistant,
) -> None:
    """Demonstrably non-dimmable lights (registry onoff, switch, or absent) prune only dimmables."""
    ent_reg = er.async_get(hass)

    # Cold-boot entity registry entry declaring onoff-only color mode -> demonstrably False.
    plug_entry = MockConfigEntry(domain="shelly", title="Plug")
    plug_entry.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "light",
        "shelly",
        "onoff_plug_uid",
        suggested_object_id="onoff_grow_plug",
        config_entry=plug_entry,
        capabilities={"supported_color_modes": ["onoff"]},
    )
    assert grow_light_dimmable_status(hass, "light.onoff_grow_plug") is False

    target_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_onoff",
        title="OnOff Tent",
        data={
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {CONF_GROW_LIGHT: "light.onoff_grow_plug"}
            )
        },
    )
    target_entry.add_to_hass(hass)

    sibling_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_sibling",
        title="Sibling Tent",
        data={
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {CONF_GROW_LIGHT: "number.sibling_pwm"}
            )
        },
    )
    sibling_entry.add_to_hass(hass)

    for domain, key in _DIMMABLE_SPECS:
        register_entity(ent_reg, entry=target_entry, domain=domain, key=key)
        register_entity(ent_reg, entry=sibling_entry, domain=domain, key=key)
    non_dimmable_keep: tuple[tuple[Platform, str], ...] = (
        (Platform.SELECT, "manual_target_mode"),
        (Platform.NUMBER, "day_temp_offset"),
        (Platform.SWITCH, "auto_tending_enabled"),
    )
    for domain, key in non_dimmable_keep:
        register_entity(ent_reg, entry=target_entry, domain=domain, key=key)

    assert cleanup_orphaned_dimmable_light_entities(hass, _as_entry(target_entry)) == len(
        _DIMMABLE_SPECS
    )
    assert cleanup_orphaned_dimmable_light_entities(hass, _as_entry(target_entry)) == 0

    for domain, key in _DIMMABLE_SPECS:
        assert not _is_registered(ent_reg, target_entry.entry_id, domain, key)
        assert _is_registered(ent_reg, sibling_entry.entry_id, domain, key)
    for domain, key in non_dimmable_keep:
        assert _is_registered(ent_reg, target_entry.entry_id, domain, key)

    # Entry with no grow light and blank entry_id returns 0 without raising.
    blank_entry = MockConfigEntry(domain=DOMAIN, entry_id="   ", title="Blank", data={})
    assert cleanup_orphaned_dimmable_light_entities(hass, _as_entry(blank_entry)) == 0


def test_capability_cleanup_prunes_unsupported_growbox_and_class_gated_entities(
    hass: HomeAssistant,
) -> None:
    """Minimal entry prunes every gated growbox and class-based entity while keeping core ones."""
    ent_reg = er.async_get(hass)
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_minimal",
        title="Minimal Tent",
        data={CONF_CARBON_FILTER_INSTALLED: False},
        options={},
    )
    entry.add_to_hass(hass)
    coord = as_coordinator(FakeEntityCoordinator(hass, entry))

    unsupported_specs: tuple[tuple[Platform, str], ...] = (
        # Sensors (description-gated)
        (Platform.SENSOR, "canopy_co2"),
        (Platform.SENSOR, "next_light_transition"),
        (Platform.SENSOR, "daily_light_integral"),
        (Platform.SENSOR, "carbon_filter_wear_hours"),
        (Platform.SENSOR, "run_energy"),
        # Sensors (class-gated power telemetry)
        (Platform.SENSOR, "lifetime_energy"),
        (Platform.SENSOR, "run_electricity_cost"),
        (Platform.SENSOR, "projected_run_electricity_cost"),
        # Binary sensor
        (Platform.BINARY_SENSOR, "dark_period_light_leak"),
        # Select (dimmable light)
        (Platform.SELECT, "light_intensity_mode"),
        # Switches
        (Platform.SWITCH, "quiet_hours_enabled"),
        (Platform.SWITCH, "circulation_breeze_variation"),
        (Platform.SWITCH, "auto_tending_enabled"),
        (Platform.SWITCH, "inspection_dim_enabled"),
        # Numbers
        (Platform.NUMBER, "min_exhaust_speed"),
        (Platform.NUMBER, "max_exhaust_speed"),
        (Platform.NUMBER, "min_circulation_speed"),
        (Platform.NUMBER, "max_circulation_speed"),
        (Platform.NUMBER, "max_light_intensity"),
        (Platform.NUMBER, "sunrise_ramp_duration"),
        # Button
        (Platform.BUTTON, "inspection_light"),
    )
    unconditional_specs: tuple[tuple[Platform, str], ...] = (
        (Platform.SENSOR, "status"),
        (Platform.BINARY_SENSOR, "condensation_risk"),
        (Platform.SELECT, "operating_mode"),
        (Platform.SELECT, "manual_target_mode"),
        (Platform.NUMBER, "day_temp_offset"),
        (Platform.BUTTON, "maintenance_pause"),
        (Platform.CLIMATE, "growbox_climate"),
    )

    for domain, key in (*unsupported_specs, *unconditional_specs):
        register_entity(ent_reg, entry=entry, domain=domain, key=key)

    removed = cleanup_orphaned_capability_entities(hass, _as_entry(entry), coord)
    assert removed == len(unsupported_specs)
    assert cleanup_orphaned_capability_entities(hass, _as_entry(entry), coord) == 0

    for domain, key in unsupported_specs:
        assert not _is_registered(ent_reg, entry.entry_id, domain, key)
    for domain, key in unconditional_specs:
        assert _is_registered(ent_reg, entry.entry_id, domain, key)


def test_capability_cleanup_preserves_supported_and_cold_boot_growbox_entities(
    hass: HomeAssistant,
) -> None:
    """Configured hardware and cold-boot unknown light/fans preserve all gated entities."""
    ent_reg = er.async_get(hass)
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_full",
        title="Full Tent",
        data={
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {
                    CONF_GROW_LIGHT: "light.cold_unknown_led",
                    CONF_EXHAUST_FAN: "fan.cold_unknown_exhaust",
                    CONF_CIRCULATION_FANS: ["fan.cold_unknown_circ"],
                }
            ),
            CONF_CARBON_FILTER_INSTALLED: True,
        },
        options={
            CONF_CO2_SENSOR: "sensor.tent_co2",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.tent_door",
            CONF_NOMINAL_PPFD_UMOL: 850.0,
            CONF_POWER_SENSOR: "sensor.tent_power",
        },
    )
    entry.add_to_hass(hass)
    coord = as_coordinator(FakeEntityCoordinator(hass, entry))

    supported_specs: tuple[tuple[Platform, str], ...] = (
        (Platform.SENSOR, "canopy_co2"),
        (Platform.SENSOR, "next_light_transition"),
        (Platform.SENSOR, "daily_light_integral"),
        (Platform.SENSOR, "carbon_filter_wear_hours"),
        (Platform.SENSOR, "run_energy"),
        (Platform.SENSOR, "lifetime_energy"),
        (Platform.SENSOR, "run_electricity_cost"),
        (Platform.SENSOR, "projected_run_electricity_cost"),
        (Platform.BINARY_SENSOR, "dark_period_light_leak"),
        (Platform.SELECT, "light_intensity_mode"),
        (Platform.SWITCH, "quiet_hours_enabled"),
        (Platform.SWITCH, "circulation_breeze_variation"),
        (Platform.SWITCH, "auto_tending_enabled"),
        (Platform.SWITCH, "inspection_dim_enabled"),
        (Platform.NUMBER, "min_exhaust_speed"),
        (Platform.NUMBER, "max_exhaust_speed"),
        (Platform.NUMBER, "min_circulation_speed"),
        (Platform.NUMBER, "max_circulation_speed"),
        (Platform.NUMBER, "max_light_intensity"),
        (Platform.NUMBER, "sunrise_ramp_duration"),
        (Platform.BUTTON, "inspection_light"),
    )
    for domain, key in supported_specs:
        register_entity(ent_reg, entry=entry, domain=domain, key=key)

    assert cleanup_orphaned_capability_entities(hass, _as_entry(entry), coord) == 0
    for domain, key in supported_specs:
        assert _is_registered(ent_reg, entry.entry_id, domain, key)


def test_capability_cleanup_preserves_power_entities_when_adapter_exposes_power_sensor(
    hass: HomeAssistant,
) -> None:
    """Adapter-level power telemetry preserves run_energy and class-gated energy/cost sensors."""
    ent_reg = er.async_get(hass)
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_adapter_pwr", title="Power Tent")
    entry.add_to_hass(hass)
    coord = as_coordinator(
        FakeEntityCoordinator(
            hass,
            entry,
            adapters={
                "grow_light:switch.light": StubAdapter(power_sensor_entity_id="sensor.light_watts")
            },
        )
    )
    power_specs: tuple[tuple[Platform, str], ...] = (
        (Platform.SENSOR, "run_energy"),
        (Platform.SENSOR, "lifetime_energy"),
        (Platform.SENSOR, "run_electricity_cost"),
        (Platform.SENSOR, "projected_run_electricity_cost"),
    )
    for domain, key in power_specs:
        register_entity(ent_reg, entry=entry, domain=domain, key=key)

    assert cleanup_orphaned_capability_entities(hass, _as_entry(entry), coord) == 0
    for domain, key in power_specs:
        assert _is_registered(ent_reg, entry.entry_id, domain, key)


def test_capability_cleanup_subentries_lung_room_curing_and_irrigation(
    hass: HomeAssistant,
) -> None:
    """Prune unsupported Lung-Room, Curing, and Irrigation subentry entities cleanly."""
    ent_reg = er.async_get(hass)
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_subs", title="Subentry Tent")
    entry.add_to_hass(hass)

    lung_sub = make_subentry(subentry_type=SUBENTRY_TYPE_LUNG_ROOM, subentry_id="sub_lung")
    jar_with_temp = make_subentry(
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="sub_jar_a",
        data={CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_a_temp"},
    )
    jar_blank_temp = make_subentry(
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="sub_jar_b",
        data={CONF_CONTAINER_TEMP_SENSOR: "   "},
    )
    irr_with_ec = make_subentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="sub_irr_a",
        data={
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc_a",
            CONF_EC_SENSOR: "sensor.ec_a",
        },
    )
    # Whitespace and non-string reservoir values must be treated as absent (matching binary_sensor).
    irr_corrupt_reservoir = make_subentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="sub_irr_b",
        data={
            CONF_SOIL_MOISTURE_SENSOR: "   ",
            CONF_EC_SENSOR: "   ",
            CONF_PH_SENSOR: 123,
            CONF_WATER_TEMP_SENSOR: True,
        },
    )
    irr_blank_id = make_subentry(subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="   ")

    coord = as_coordinator(
        FakeEntityCoordinator(
            hass,
            entry,
            lung_room_subentry=lung_sub,
            curing_container_subentries=(jar_with_temp, jar_blank_temp),
            irrigation_zone_subentries=(irr_with_ec, irr_corrupt_reservoir, irr_blank_id),
        )
    )

    to_prune: tuple[tuple[Platform, str, str], ...] = (
        # Lung room without ventilation or actuators
        (Platform.NUMBER, "lung_room_min_ventilation", "sub_lung"),
        (Platform.NUMBER, "lung_room_max_ventilation", "sub_lung"),
        (Platform.NUMBER, "lung_room_quiet_max_ventilation", "sub_lung"),
        (Platform.SWITCH, "lung_room_quiet_hours_enabled", "sub_lung"),
        # Curing jar B has whitespace-only temperature sensor
        (Platform.SENSOR, "curing_jar_temperature", "sub_jar_b"),
        # Irrigation zone A lacks pH and water-temp sensors
        (Platform.SENSOR, "reservoir_ph", "sub_irr_a"),
        (Platform.SENSOR, "reservoir_water_temperature", "sub_irr_a"),
        # Irrigation zone B has only blank/corrupt sensor values -> prune all optional + drift
        (Platform.SENSOR, "soil_moisture", "sub_irr_b"),
        (Platform.SENSOR, "reservoir_ec", "sub_irr_b"),
        (Platform.SENSOR, "reservoir_ph", "sub_irr_b"),
        (Platform.SENSOR, "reservoir_water_temperature", "sub_irr_b"),
        (Platform.BINARY_SENSOR, IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.key, "sub_irr_b"),
    )
    to_keep: tuple[tuple[Platform, str, str], ...] = (
        # Lung room unconditional entities
        (Platform.NUMBER, "lung_room_max_rh", "sub_lung"),
        (Platform.NUMBER, "lung_room_min_temp", "sub_lung"),
        (Platform.NUMBER, "lung_room_max_temp", "sub_lung"),
        (Platform.SENSOR, "lung_room_status", "sub_lung"),
        (Platform.BINARY_SENSOR, "lung_room_mold_risk", "sub_lung"),
        # Curing jar A (temp configured) and jar B unconditional entities
        (Platform.SENSOR, "curing_jar_humidity", "sub_jar_a"),
        (Platform.SENSOR, "curing_jar_temperature", "sub_jar_a"),
        (Platform.BINARY_SENSOR, "curing_burp_needed", "sub_jar_a"),
        (Platform.SENSOR, "curing_jar_humidity", "sub_jar_b"),
        (Platform.BINARY_SENSOR, "curing_burp_needed", "sub_jar_b"),
        # Irrigation zone A supported sensors + reservoir drift binary sensor
        (Platform.SENSOR, "irrigation_status", "sub_irr_a"),
        (Platform.SENSOR, "irrigation_daily_runtime", "sub_irr_a"),
        (Platform.SENSOR, "soil_moisture", "sub_irr_a"),
        (Platform.SENSOR, "reservoir_ec", "sub_irr_a"),
        (Platform.BINARY_SENSOR, "irrigation_lockout", "sub_irr_a"),
        (Platform.BINARY_SENSOR, IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.key, "sub_irr_a"),
        # Irrigation zone B unconditional entities
        (Platform.SENSOR, "irrigation_status", "sub_irr_b"),
        (Platform.BINARY_SENSOR, "irrigation_lockout", "sub_irr_b"),
        (Platform.BUTTON, "water_now", "sub_irr_b"),
    )

    for domain, key, sub_id in (*to_prune, *to_keep):
        register_entity(ent_reg, entry=entry, domain=domain, key=key, subentry_id=sub_id)

    removed = cleanup_orphaned_capability_entities(hass, _as_entry(entry), coord)
    assert removed == len(to_prune)

    for domain, key, sub_id in to_prune:
        assert not _is_registered(ent_reg, entry.entry_id, domain, key, subentry_id=sub_id)
    for domain, key, sub_id in to_keep:
        assert _is_registered(ent_reg, entry.entry_id, domain, key, subentry_id=sub_id)


def test_capability_cleanup_preserves_lung_room_ventilation_entities_when_configured(
    hass: HomeAssistant,
) -> None:
    """Lung-Room ventilation entity preserves ventilation numbers and quiet-hours switch."""
    ent_reg = er.async_get(hass)
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_lung_vent", title="Vent Tent")
    entry.add_to_hass(hass)

    lung_sub = make_subentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        subentry_id="sub_lung_vent",
        data={CONF_ROOM_VENTILATION_ENTITY: "fan.room_kwl"},
    )
    coord = as_coordinator(FakeEntityCoordinator(hass, entry, lung_room_subentry=lung_sub))

    lung_specs: tuple[tuple[Platform, str], ...] = (
        (Platform.NUMBER, "lung_room_min_ventilation"),
        (Platform.NUMBER, "lung_room_max_ventilation"),
        (Platform.NUMBER, "lung_room_quiet_max_ventilation"),
        (Platform.SWITCH, "lung_room_quiet_hours_enabled"),
    )
    for domain, key in lung_specs:
        register_entity(
            ent_reg, entry=entry, domain=domain, key=key, subentry_id=lung_sub.subentry_id
        )

    assert cleanup_orphaned_capability_entities(hass, _as_entry(entry), coord) == 0
    for domain, key in lung_specs:
        assert _is_registered(
            ent_reg, entry.entry_id, domain, key, subentry_id=lung_sub.subentry_id
        )
