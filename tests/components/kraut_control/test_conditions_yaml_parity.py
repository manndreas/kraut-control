"""Schema, target-filtering, and runtime parity tests for conditions.yaml."""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from typing import Any

import probatio
import pytest
from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntityDescription,
)
from homeassistant.components.binary_sensor.const import DOMAIN as BINARY_SENSOR_DOMAIN
from homeassistant.components.websocket_api.automation import async_get_conditions_for_target
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector
from homeassistant.helpers.automation import ANY_DEVICE_CLASS
from homeassistant.helpers.condition import (
    EntityStateConditionBase,
    async_get_all_descriptions,
)
from homeassistant.helpers.condition.descriptions import _CONDITIONS_DESCRIPTION_SCHEMA
from homeassistant.helpers.entity import entity_sources
from homeassistant.setup import async_setup_component
from homeassistant.util.yaml import load_yaml_dict
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.automation import AUTOMATION_SPECS
from custom_components.kraut_control.binary_sensor import (
    CURING_BURP_DESCRIPTION,
    GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
    IRRIGATION_LOCKOUT_DESCRIPTION,
    IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
    LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION,
    LUNG_ROOM_MOLD_RISK_DESCRIPTION,
)
from custom_components.kraut_control.condition import CONDITIONS
from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import make_growbox_entry

_COMPONENT_DIR = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control"
_CONDITIONS_YAML = _COMPONENT_DIR / "conditions.yaml"
_TRIGGERS_YAML = _COMPONENT_DIR / "triggers.yaml"
_STRINGS_JSON = _COMPONENT_DIR / "strings.json"
_DE_JSON = _COMPONENT_DIR / "translations" / "de.json"


def _load_json(path: Path) -> dict[str, Any]:
    """Load a UTF-8 JSON mapping from ``path``."""
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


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
    return {desc.key: desc for desc in descriptions}


def test_conditions_yaml_schema_target_filters_and_selector_parity() -> None:
    """Verify conditions.yaml against HA schemas, condition.py specs, triggers.yaml, and strings."""
    raw_conditions = load_yaml_dict(str(_CONDITIONS_YAML))
    raw_triggers = load_yaml_dict(str(_TRIGGERS_YAML))
    strings_en = _load_json(_STRINGS_JSON)
    strings_de = _load_json(_DE_JSON)
    descriptions_by_key = _all_binary_sensor_descriptions()

    # Validate the entire file against Home Assistant's live condition-description schema.
    validated = _CONDITIONS_DESCRIPTION_SCHEMA(raw_conditions)

    expected_keys = [spec.key for spec in AUTOMATION_SPECS]
    assert list(raw_conditions) == expected_keys
    assert list(validated) == expected_keys
    assert list(raw_triggers) == expected_keys
    assert list(CONDITIONS) == expected_keys
    assert set(strings_en["conditions"]) == set(expected_keys)
    assert set(strings_de["conditions"]) == set(expected_keys)

    for spec in AUTOMATION_SPECS:
        cond_cls = CONDITIONS[spec.key]
        assert issubclass(cond_cls, EntityStateConditionBase)

        raw_entry = raw_conditions[spec.key]
        assert isinstance(raw_entry, dict)
        assert set(raw_entry) == {"target", "fields"}

        target = raw_entry["target"]
        assert isinstance(target, dict)
        # Keep target.entity (never target.device) and mirror triggers.yaml target blocks 1:1.
        assert "device" not in target
        assert target == raw_triggers[spec.key]["target"]

        entity_filters = target["entity"]
        assert isinstance(entity_filters, list) and len(entity_filters) == 1
        entity_filter = entity_filters[0]
        assert entity_filter["domain"] == BINARY_SENSOR_DOMAIN
        assert entity_filter["integration"] == DOMAIN

        domain_spec = cond_cls._domain_specs[BINARY_SENSOR_DOMAIN]
        # Runtime DomainSpec relies on exact unique_id matching so customized device_class still works.
        assert domain_spec.device_class is ANY_DEVICE_CLASS
        if spec.problem_only:
            assert entity_filter.get("device_class") == BinarySensorDeviceClass.PROBLEM.value
        else:
            assert "device_class" not in entity_filter

        suffixes = (
            (spec.unique_id_suffix,)
            if isinstance(spec.unique_id_suffix, str)
            else spec.unique_id_suffix
        )
        has_categorized_sensor = any(
            descriptions_by_key[s.removeprefix("_")].entity_category is not None for s in suffixes
        )

        # Confirm TargetSelector validates the exact target config without coercion errors.
        validated_target = selector.TargetSelector.CONFIG_SCHEMA(target)
        if has_categorized_sensor:
            assert target.get("primary_entities_only") is False
            assert validated_target["primary_entities_only"] is False
        else:
            assert "primary_entities_only" not in target
            assert validated_target.get("primary_entities_only", True) is True

        fields = raw_entry["fields"]
        assert set(fields) == {"behavior", "for"}

        behavior_field = fields["behavior"]
        assert behavior_field["required"] is True
        assert behavior_field["default"] == "any"
        behavior_selector_cfg = behavior_field["selector"]
        assert behavior_selector_cfg == {"automation_behavior": {"mode": "condition"}}
        behavior_selector = selector.selector(behavior_selector_cfg)
        assert isinstance(behavior_selector, selector.AutomationBehaviorSelector)
        assert behavior_selector("any") == "any"
        assert behavior_selector("all") == "all"
        for trigger_only_mode in ("each", "first"):
            with pytest.raises(probatio.Invalid):
                behavior_selector(trigger_only_mode)

        for_field = fields["for"]
        assert for_field["required"] is True
        assert for_field["default"] == "00:00:00"
        assert cv.positive_time_period(for_field["default"]) == timedelta(0)
        for_selector_cfg = for_field["selector"]
        assert set(for_selector_cfg) == {"duration"}
        selector.validate_selector(for_selector_cfg)

        for locale_label, catalog in (("en", strings_en), ("de", strings_de)):
            cond_strings = catalog["conditions"][spec.key]
            assert isinstance(cond_strings.get("name"), str) and cond_strings["name"].strip(), (
                f"Missing {locale_label} name for condition {spec.key}"
            )
            assert (
                isinstance(cond_strings.get("description"), str)
                and cond_strings["description"].strip()
            ), f"Missing {locale_label} description for condition {spec.key}"
            assert set(cond_strings["fields"]) == {"behavior", "for"}
            for field_key in ("behavior", "for"):
                field_name = cond_strings["fields"][field_key].get("name")
                assert isinstance(field_name, str) and field_name.strip(), (
                    f"Missing {locale_label} field label for {spec.key}.{field_key}"
                )


async def test_conditions_yaml_defaults_validate_against_condition_classes(
    hass: HomeAssistant,
) -> None:
    """Verify the YAML field defaults are accepted by every condition class's config validator."""
    raw_conditions = load_yaml_dict(str(_CONDITIONS_YAML))
    for spec in AUTOMATION_SPECS:
        cond_cls = CONDITIONS[spec.key]
        fields = raw_conditions[spec.key]["fields"]
        validated = await cond_cls.async_validate_config(
            hass,
            {
                "target": {"entity_id": "binary_sensor.placeholder"},
                "options": {
                    "behavior": fields["behavior"]["default"],
                    "for": fields["for"]["default"],
                },
            },
        )
        assert validated["options"]["behavior"] == "any"
        assert validated["options"]["for"] == timedelta(0)


async def test_conditions_for_target_respects_integration_device_class_and_diagnostic(
    hass: HomeAssistant,
) -> None:
    """Verify HA target lookup matches diagnostic growbox sensors and rejects foreign targets."""
    hass.states.async_set("sensor.t1", "23.0")
    hass.states.async_set("sensor.h1", "55.0")
    hass.states.async_set("light.grow_led", "off")

    entry = make_growbox_entry(
        name="Target Parity Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.grow_led",
        operating_mode="advisor",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    descriptions = await async_get_all_descriptions(hass)
    expected_condition_ids = {f"{DOMAIN}.{spec.key}" for spec in AUTOMATION_SPECS}
    problem_condition_ids = {
        f"{DOMAIN}.{spec.key}" for spec in AUTOMATION_SPECS if spec.problem_only
    }
    advisory_condition_ids = {
        f"{DOMAIN}.{spec.key}" for spec in AUTOMATION_SPECS if not spec.problem_only
    }
    assert expected_condition_ids <= set(descriptions)
    for condition_id in expected_condition_ids:
        assert descriptions[condition_id] is not None

    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    growbox_device = dev_reg.async_get_device_by_identifier(
        (DOMAIN, entry.entry_id), entry.entry_id
    )
    assert growbox_device is not None

    # Without fire detectors bound, growbox binary sensors are DIAGNOSTIC only, so device-level
    # lookup matches the 8 diagnostic-aware conditions and excludes primary-only conditions.
    primary_only_conditions = {
        f"{DOMAIN}.irrigation_lockout",
        f"{DOMAIN}.curing_burp_needed",
        f"{DOMAIN}.fire_shutdown",
    }
    growbox_expected_conditions = expected_condition_ids - primary_only_conditions
    growbox_conditions = await async_get_conditions_for_target(
        hass, {"device_id": growbox_device.id}, expand_group=True
    )
    assert {cid for cid in growbox_conditions if cid.startswith(f"{DOMAIN}.")} == (
        growbox_expected_conditions
    )

    # Direct entity_id lookup bypasses primary_entities_only expansion, so a KrautControl problem
    # binary sensor matches all 10 (problem + any-binary-sensor) condition descriptions.
    problem_entity_id = ent_reg.async_get_entity_id(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "condensation_risk"),
    )
    assert problem_entity_id is not None
    problem_conditions = await async_get_conditions_for_target(
        hass, {"entity_id": problem_entity_id}, expand_group=True
    )
    assert {cid for cid in problem_conditions if cid.startswith(f"{DOMAIN}.")} == (
        expected_condition_ids
    )

    # A non-problem KrautControl binary sensor matches only the 4 advisory (problem_only=False) conditions.
    advisory_entity_id = ent_reg.async_get_entity_id(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "phase_plan_due"),
    )
    assert advisory_entity_id is not None
    advisory_conditions = await async_get_conditions_for_target(
        hass, {"entity_id": advisory_entity_id}, expand_group=True
    )
    kraut_advisory_matches = {cid for cid in advisory_conditions if cid.startswith(f"{DOMAIN}.")}
    assert kraut_advisory_matches == advisory_condition_ids
    assert kraut_advisory_matches.isdisjoint(problem_condition_ids)

    # A non-binary KrautControl sensor must never match any KrautControl binary condition.
    temp_sensor_id = ent_reg.async_get_entity_id(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "canopy_temperature"),
    )
    assert temp_sensor_id is not None
    assert temp_sensor_id in entity_sources(hass)
    sensor_conditions = await async_get_conditions_for_target(
        hass, {"entity_id": temp_sensor_id}, expand_group=True
    )
    assert {cid for cid in sensor_conditions if cid.startswith(f"{DOMAIN}.")} == set()

    # An unrelated core entity (input_boolean) must never match any KrautControl condition.
    assert await async_setup_component(
        hass, "input_boolean", {"input_boolean": {"unrelated_toggle": {}}}
    )
    await hass.async_block_till_done()
    assert "input_boolean.unrelated_toggle" in entity_sources(hass)
    toggle_conditions = await async_get_conditions_for_target(
        hass, {"entity_id": "input_boolean.unrelated_toggle"}, expand_group=True
    )
    assert {cid for cid in toggle_conditions if cid.startswith(f"{DOMAIN}.")} == set()

    # An unrelated integration's device and problem binary sensor must never match KrautControl conditions.
    foreign_entry = MockConfigEntry(domain="other_integration", title="Other Device")
    foreign_entry.add_to_hass(hass)
    foreign_device = dev_reg.async_get_or_create(
        config_entry_id=foreign_entry.entry_id,
        identifiers={("other_integration", "dev_1")},
        name="Foreign Device",
    )
    foreign_binary = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        "other_integration",
        "foreign_problem_uid",
        config_entry=foreign_entry,
        device_id=foreign_device.id,
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        suggested_object_id="foreign_problem",
    )
    hass.states.async_set(
        foreign_binary.entity_id,
        "off",
        {"device_class": BinarySensorDeviceClass.PROBLEM},
    )
    entity_sources(hass)[foreign_binary.entity_id] = {"domain": "other_integration"}

    foreign_device_conditions = await async_get_conditions_for_target(
        hass, {"device_id": foreign_device.id}, expand_group=True
    )
    assert {cid for cid in foreign_device_conditions if cid.startswith(f"{DOMAIN}.")} == set()

    foreign_entity_conditions = await async_get_conditions_for_target(
        hass, {"entity_id": foreign_binary.entity_id}, expand_group=True
    )
    assert {cid for cid in foreign_entity_conditions if cid.startswith(f"{DOMAIN}.")} == set()
