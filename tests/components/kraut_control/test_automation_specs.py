"""Unit and integration tests for shared automation specs and entity matching."""

from __future__ import annotations

import json
from dataclasses import FrozenInstanceError
from pathlib import Path
from typing import cast

import pytest
from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntityDescription,
)
from homeassistant.components.binary_sensor.const import DOMAIN as BINARY_SENSOR_DOMAIN
from homeassistant.config_entries import ConfigSubentryData
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.automation import ANY_DEVICE_CLASS, DomainSpec
from homeassistant.helpers.condition import ConditionConfig, EntityStateConditionBase
from homeassistant.helpers.trigger import EntityTargetStateTriggerBase, TriggerConfig
from homeassistant.util.yaml import load_yaml_dict
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import automation as automation_mod
from custom_components.kraut_control.automation import (
    ANY_BINARY_SENSOR_SPECS,
    AUTOMATION_SPECS,
    PROBLEM_DOMAIN_SPECS,
    BinaryAutomationSpec,
    filter_kraut_binary_entities,
)
from custom_components.kraut_control.binary_sensor import (
    CURING_BURP_DESCRIPTION,
    GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
    IRRIGATION_LOCKOUT_DESCRIPTION,
    IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
    LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION,
    LUNG_ROOM_MOLD_RISK_DESCRIPTION,
)
from custom_components.kraut_control.condition import CONDITIONS
from custom_components.kraut_control.const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_FIRE_DETECTORS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_ZONE_NAME,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.trigger import TRIGGERS

from ._helpers import make_growbox_entry

_COMPONENT_DIR = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control"


def _all_binary_sensor_descriptions() -> dict[str, BinarySensorEntityDescription]:
    """Return every growbox and subentry binary sensor description keyed by ``key``."""
    descriptions: tuple[BinarySensorEntityDescription, ...] = (
        *GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
        LUNG_ROOM_MOLD_RISK_DESCRIPTION,
        LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION,
        CURING_BURP_DESCRIPTION,
        IRRIGATION_LOCKOUT_DESCRIPTION,
        IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
    )
    by_key = {desc.key: desc for desc in descriptions}
    assert len(by_key) == len(descriptions)
    return by_key


def test_exports_and_domain_specs_immutability() -> None:
    """Verify RUF022-sorted ``__all__`` exports and read-only domain spec mappings."""
    expected = (
        "ANY_BINARY_SENSOR_SPECS",
        "AUTOMATION_SPECS",
        "PROBLEM_DOMAIN_SPECS",
        "BinaryAutomationSpec",
        "filter_kraut_binary_entities",
    )
    assert automation_mod.__all__ == expected

    assert PROBLEM_DOMAIN_SPECS[BINARY_SENSOR_DOMAIN] == DomainSpec(device_class=ANY_DEVICE_CLASS)
    assert ANY_BINARY_SENSOR_SPECS[BINARY_SENSOR_DOMAIN] == DomainSpec(
        device_class=ANY_DEVICE_CLASS
    )

    with pytest.raises(TypeError):
        cast(dict[str, DomainSpec], PROBLEM_DOMAIN_SPECS)["sensor"] = DomainSpec()
    with pytest.raises(TypeError):
        cast(dict[str, DomainSpec], ANY_BINARY_SENSOR_SPECS)["sensor"] = DomainSpec()

    spec = BinaryAutomationSpec(key="custom_alert", unique_id_suffix="_custom_alert")
    assert spec.domain_specs is PROBLEM_DOMAIN_SPECS
    with pytest.raises(FrozenInstanceError):
        spec.key = "mutated"  # type: ignore[misc]

    advisory = BinaryAutomationSpec(
        key="custom_ready",
        unique_id_suffix=("_custom_ready", "_alt_ready"),
        problem_only=False,
    )
    assert advisory.domain_specs is ANY_BINARY_SENSOR_SPECS


@pytest.mark.parametrize(
    ("key", "suffix", "match"),
    [
        ("", "_device_fault", "key"),
        ("   ", "_device_fault", "key"),
        (" device_fault", "_device_fault", "key"),
        ("device fault", "_device_fault", "key"),
        ("device_fault", (), "at least one suffix"),
        ("device_fault", "", "start with '_'"),
        ("device_fault", "   ", "start with '_'"),
        ("device_fault", "_", "start with '_'"),
        ("device_fault", "_ ", "start with '_'"),
        ("device_fault", " _device_fault", "start with '_'"),
        ("device_fault", "_device fault", "start with '_'"),
        ("device_fault", "device_fault", "start with '_'"),
        ("device_fault", ("_device_fault", ""), "start with '_'"),
        ("device_fault", ("_device_fault", "_device_fault"), "duplicates"),
    ],
)
def test_binary_automation_spec_rejects_invalid_inputs(
    key: str,
    suffix: str | tuple[str, ...],
    match: str,
) -> None:
    """Reject blank keys, malformed suffixes, empty tuples, and duplicate suffixes."""
    with pytest.raises(ValueError, match=match):
        BinaryAutomationSpec(key=key, unique_id_suffix=suffix)


def test_automation_specs_cross_check_against_binary_sensors_yaml_and_strings() -> None:
    """Verify every spec matches binary_sensor.py device classes, YAML schemas, and strings."""
    descriptions_by_key = _all_binary_sensor_descriptions()
    triggers_yaml = load_yaml_dict(str(_COMPONENT_DIR / "triggers.yaml"))
    conditions_yaml = load_yaml_dict(str(_COMPONENT_DIR / "conditions.yaml"))
    strings = json.loads((_COMPONENT_DIR / "strings.json").read_text(encoding="utf-8"))

    spec_keys = [spec.key for spec in AUTOMATION_SPECS]
    assert len(spec_keys) == len(set(spec_keys))
    assert set(spec_keys) == set(triggers_yaml) == set(conditions_yaml)
    assert set(spec_keys) == set(strings["triggers"]) == set(strings["conditions"])
    assert set(spec_keys) == set(TRIGGERS) == set(CONDITIONS)

    seen_suffixes: set[str] = set()
    for spec in AUTOMATION_SPECS:
        suffixes = (
            (spec.unique_id_suffix,)
            if isinstance(spec.unique_id_suffix, str)
            else spec.unique_id_suffix
        )
        for suffix in suffixes:
            assert suffix not in seen_suffixes, f"Duplicate suffix across specs: {suffix}"
            seen_suffixes.add(suffix)

            sensor_key = suffix.removeprefix("_")
            assert sensor_key in descriptions_by_key, (
                f"Spec {spec.key!r} suffix {suffix!r} does not match any binary sensor description"
            )
            desc = descriptions_by_key[sensor_key]
            is_problem = desc.device_class == BinarySensorDeviceClass.PROBLEM
            assert spec.problem_only is is_problem, (
                f"Spec {spec.key!r} problem_only={spec.problem_only} disagrees with "
                f"{sensor_key!r} device_class={desc.device_class!r}"
            )

        trig_cls = TRIGGERS[spec.key]
        cond_cls = CONDITIONS[spec.key]
        assert issubclass(trig_cls, EntityTargetStateTriggerBase)
        assert issubclass(cond_cls, EntityStateConditionBase)
        assert trig_cls._domain_specs is spec.domain_specs
        assert cond_cls._domain_specs is spec.domain_specs


def test_filter_kraut_binary_entities_precision_and_edge_cases(hass: HomeAssistant) -> None:
    """Verify domain, platform, exact unique_id matching, UUID rejection, and fail-closed inputs."""
    ent_reg = er.async_get(hass)
    config_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="tent_alpha",
        title="Tent Alpha",
        subentries_data=(
            ConfigSubentryData(
                data={},
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Lung Room",
                unique_id="lung_room_alpha",
            ),
            ConfigSubentryData(
                data={},
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Zone 1",
                unique_id="zone_1_alpha",
            ),
        ),
    )
    config_entry.add_to_hass(hass)
    subentries = {sub.subentry_type: sub for sub in config_entry.subentries.values()}
    lung_sub_id = subentries[SUBENTRY_TYPE_LUNG_ROOM].subentry_id
    irr_sub_id = subentries[SUBENTRY_TYPE_IRRIGATION_ZONE].subentry_id

    # Valid growbox and subentry binary sensors (including a user-renamed entity_id)
    cond_entry = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "condensation_risk"),
        config_entry=config_entry,
        suggested_object_id="custom_renamed_mold_alarm",
    )
    lung_entry = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "lung_room_mold_risk", subentry_id=lung_sub_id),
        config_entry=config_entry,
        config_subentry_id=lung_sub_id,
        suggested_object_id="lung_room_mold_risk",
    )
    irr_entry = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "irrigation_lockout", subentry_id=irr_sub_id),
        config_entry=config_entry,
        config_subentry_id=irr_sub_id,
        suggested_object_id="zone_1_irrigation_lockout",
    )

    # Collision decoys: same config/subentry with a longer key sharing the suffix substring
    growbox_collision = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "extra_condensation_risk"),
        config_entry=config_entry,
        suggested_object_id="extra_condensation_risk",
    )
    subentry_collision = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(
            config_entry.entry_id,
            "extra_irrigation_lockout",
            subentry_id=irr_sub_id,
        ),
        config_entry=config_entry,
        config_subentry_id=irr_sub_id,
        suggested_object_id="extra_irrigation_lockout",
    )

    # Non-binary-sensor KrautControl entity with identical suffix
    non_binary_entry = ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "condensation_risk"),
        config_entry=config_entry,
        suggested_object_id="sensor_condensation_risk",
    )
    # Foreign integration binary sensor with identical unique_id
    foreign_entry = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        "other_integration",
        entity_unique_id(config_entry.entry_id, "condensation_risk"),
        suggested_object_id="foreign_condensation_risk",
    )

    # Unattached registry entries (config_entry_id=None) covering fallback and empty unique_id
    unattached_valid = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        "orphan_tent_device_fault",
        suggested_object_id="orphan_device_fault",
    )
    unattached_bare_suffix = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        "_device_fault",
        suggested_object_id="bare_suffix_device_fault",
    )
    unattached_blank_prefix = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        "   _device_fault",
        suggested_object_id="blank_prefix_device_fault",
    )
    unattached_empty_uid = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        "",
        suggested_object_id="empty_uid_sensor",
    )

    # Customized non-problem device_class still matches via exact unique_id
    custom_dc_entry = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "dark_period_light_leak"),
        config_entry=config_entry,
        original_device_class=BinarySensorDeviceClass.SAFETY,
        suggested_object_id="custom_dc_light_leak",
    )

    # Disabled KrautControl binary sensors must always be excluded
    disabled_growbox = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "device_fault"),
        config_entry=config_entry,
        disabled_by=er.RegistryEntryDisabler.USER,
        suggested_object_id="disabled_device_fault",
    )
    disabled_subentry = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "curing_burp_needed", subentry_id=irr_sub_id),
        config_entry=config_entry,
        config_subentry_id=irr_sub_id,
        disabled_by=er.RegistryEntryDisabler.INTEGRATION,
        suggested_object_id="disabled_curing_burp",
    )
    disabled_unattached = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        "disabled_orphan_device_fault",
        disabled_by=er.RegistryEntryDisabler.USER,
        suggested_object_id="disabled_orphan_device_fault",
    )

    # Whitespace-only config_entry_id falls back cleanly to suffix matching
    blank_ce = MockConfigEntry(domain=DOMAIN, entry_id="   ", title="Blank ID")
    blank_ce.add_to_hass(hass)
    blank_ce_entry = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        "fallback_tent_device_fault",
        config_entry=blank_ce,
        suggested_object_id="blank_ce_device_fault",
    )

    candidates = frozenset(
        {
            cond_entry.entity_id,
            cond_entry.id,  # Registry UUID must never match as an entity_id
            lung_entry.entity_id,
            irr_entry.entity_id,
            custom_dc_entry.entity_id,
            disabled_growbox.entity_id,
            disabled_subentry.entity_id,
            disabled_unattached.entity_id,
            growbox_collision.entity_id,
            subentry_collision.entity_id,
            non_binary_entry.entity_id,
            foreign_entry.entity_id,
            unattached_valid.entity_id,
            unattached_bare_suffix.entity_id,
            unattached_blank_prefix.entity_id,
            unattached_empty_uid.entity_id,
            blank_ce_entry.entity_id,
            "binary_sensor.unregistered_entity",
            "",
        }
    )

    # Multi-suffix match across renamed growbox sensor + Lung Room subentry, ignoring decoys
    assert filter_kraut_binary_entities(
        hass,
        candidates,
        unique_id_suffix=("_condensation_risk", "_lung_room_mold_risk", "_condensation_risk"),
    ) == {cond_entry.entity_id, lung_entry.entity_id}

    # Subentry exact matching rejects extra_irrigation_lockout collision
    assert filter_kraut_binary_entities(
        hass,
        candidates,
        unique_id_suffix="_irrigation_lockout",
    ) == {irr_entry.entity_id}

    # Fallback path matches unattached/blank-entry-id valid unique_ids and excludes disabled/bare/empty
    assert filter_kraut_binary_entities(
        hass,
        candidates,
        unique_id_suffix="_device_fault",
    ) == {unattached_valid.entity_id, blank_ce_entry.entity_id}

    # Disabled subentry sensor is excluded even with exact config/subentry unique_id match
    assert (
        filter_kraut_binary_entities(
            hass,
            candidates,
            unique_id_suffix="_curing_burp_needed",
        )
        == set()
    )

    # Customized non-problem device_class still matches via exact unique_id
    assert filter_kraut_binary_entities(
        hass,
        candidates,
        unique_id_suffix="_dark_period_light_leak",
    ) == {custom_dc_entry.entity_id}

    # Mixed tuple with blank entry drops the invalid entry rather than matching everything
    assert filter_kraut_binary_entities(
        hass,
        candidates,
        unique_id_suffix=("_irrigation_lockout", "", "   ", "_", "irrigation_lockout"),
    ) == {irr_entry.entity_id}

    # Fail-closed on empty/blank/malformed suffixes and empty entity sets
    for bad_suffix in ("", "   ", "_", "condensation_risk", (), ("",), ("", "   ", "_")):
        assert filter_kraut_binary_entities(hass, candidates, unique_id_suffix=bad_suffix) == set()
    assert filter_kraut_binary_entities(hass, set(), unique_id_suffix="_condensation_risk") == set()


async def test_all_automation_triggers_and_conditions_match_only_their_binary_sensors(
    hass: HomeAssistant,
) -> None:
    """End-to-end check that all 10 trigger/condition pairs resolve exact KrautControl entities."""
    hass.states.async_set("sensor.t1", "23.0")
    hass.states.async_set("sensor.h1", "55.0")
    hass.states.async_set("light.grow_led", "off")
    hass.states.async_set("sensor.room_t", "21.0")
    hass.states.async_set("sensor.room_h", "50.0")
    hass.states.async_set("sensor.jar_rh", "62.0")
    hass.states.async_set("sensor.soil_vwc", "45.0")
    hass.states.async_set("switch.irr_pump", "off")
    hass.states.async_set("binary_sensor.spec_smoke", "off")

    entry = make_growbox_entry(
        name="Automation Spec Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.grow_led",
        operating_mode="advisor",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.spec_smoke"]},
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Spec Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Spec Room",
                unique_id="spec_room_uid",
            ),
            ConfigSubentryData(
                data={
                    CONF_CONTAINER_NAME: "Spec Jar",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
                },
                subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
                title="Spec Jar",
                unique_id="spec_jar_uid",
            ),
            ConfigSubentryData(
                data={
                    CONF_ZONE_NAME: "Spec Zone",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_pump",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.soil_vwc",
                },
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Spec Zone",
                unique_id="spec_zone_uid",
            ),
        ),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    subs = {sub.subentry_type: sub.subentry_id for sub in entry.subentries.values()}
    all_entity_ids = {state.entity_id for state in hass.states.async_all()}
    target = {"entity_id": sorted(all_entity_ids)}

    expected_by_key: dict[str, set[str]] = {
        "condensation_risk": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "condensation_risk"),
            )
            or "",
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(
                    entry.entry_id,
                    "lung_room_mold_risk",
                    subentry_id=subs[SUBENTRY_TYPE_LUNG_ROOM],
                ),
            )
            or "",
        },
        "dark_period_light_leak": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "dark_period_light_leak"),
            )
            or "",
        },
        "device_fault": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "device_fault"),
            )
            or "",
        },
        "irrigation_lockout": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(
                    entry.entry_id,
                    "irrigation_lockout",
                    subentry_id=subs[SUBENTRY_TYPE_IRRIGATION_ZONE],
                ),
            )
            or "",
        },
        "curing_burp_needed": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(
                    entry.entry_id,
                    "curing_burp_needed",
                    subentry_id=subs[SUBENTRY_TYPE_CURING_CONTAINER],
                ),
            )
            or "",
        },
        "drying_equilibrium_ready": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "drying_equilibrium_ready"),
            )
            or "",
        },
        "device_at_capacity": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "actuator_at_capacity"),
            )
            or "",
        },
        "action_hint_active": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "action_hint_active"),
            )
            or "",
        },
        "phase_plan_due": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "phase_plan_due"),
            )
            or "",
        },
        "harvest_slot_open": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "harvest_slot_open"),
            )
            or "",
        },
        "fire_shutdown": {
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(entry.entry_id, "fire_shutdown"),
            )
            or "",
            ent_reg.async_get_entity_id(
                BINARY_SENSOR_DOMAIN,
                DOMAIN,
                entity_unique_id(
                    entry.entry_id,
                    "lung_room_fire_shutdown",
                    subentry_id=subs[SUBENTRY_TYPE_LUNG_ROOM],
                ),
            )
            or "",
        },
    }

    assert set(expected_by_key) == {spec.key for spec in AUTOMATION_SPECS}
    for spec in AUTOMATION_SPECS:
        expected = expected_by_key[spec.key]
        assert "" not in expected, f"Missing registered binary sensor for spec {spec.key!r}"

        trig_cls = TRIGGERS[spec.key]
        assert issubclass(trig_cls, EntityTargetStateTriggerBase)
        trig = trig_cls(hass, TriggerConfig(key=f"{DOMAIN}.{spec.key}", target=target, options={}))
        assert trig.entity_filter(all_entity_ids) == expected

        cond_cls = CONDITIONS[spec.key]
        assert issubclass(cond_cls, EntityStateConditionBase)
        cond = cond_cls(hass, ConditionConfig(target=target, options={"behavior": "any"}))
        try:
            assert cond.entity_filter(all_entity_ids) == expected
        finally:
            cond.async_unload()
